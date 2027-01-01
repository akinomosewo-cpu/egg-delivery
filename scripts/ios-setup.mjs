// Finishes the iPhone project on the Mac: Face ID and notifications.
// Runs as part of "npm run ios". Safe to run again and again.
import fs from "node:fs";
import path from "node:path";

const root = process.argv[2] || "ios/App";
const at = (...p) => path.join(root, ...p);
const stop = (why) => { console.error(`\nSTOPPED: ${why}\nSend this message to Claude.\n`); process.exit(1); };
const say = (what) => console.log(`  ${what}`);
if (!fs.existsSync(at("App", "Info.plist"))) stop(`Can't find ${at("App", "Info.plist")}. Run this on the Mac, inside the egg-delivery folder.`);

// 1. Face ID
const plist = at("App", "Info.plist");
let text = fs.readFileSync(plist, "utf8");
if (!text.includes("NSFaceIDUsageDescription")) {
  const end = text.lastIndexOf("</dict>");
  if (end < 0) stop("Can't read Info.plist.");
  fs.writeFileSync(plist, `${text.slice(0, end)}\t<key>NSFaceIDUsageDescription</key>\n\t<string>Open Admin quickly without typing your PIN.</string>\n${text.slice(end)}`);
}
say("Face ID: ready");

// 2. Passing Apple's answer on to the app. Without these two functions the
//    iPhone says yes to notifications but the app never finds out.
const delegate = at("App", "AppDelegate.swift");
if (!fs.existsSync(delegate)) stop("Can't find AppDelegate.swift.");
text = fs.readFileSync(delegate, "utf8");
if (/Messaging\.messaging\(\)|MessagingDelegate/.test(text)) stop("AppDelegate.swift still has the old Firebase messaging code. Send Claude that file too.");
if (!text.includes("capacitorDidRegisterForRemoteNotifications")) {
  if (/didRegisterForRemoteNotificationsWithDeviceToken/.test(text)) stop("AppDelegate.swift handles notifications in a way I don't know. Send Claude that file too.");
  const end = text.lastIndexOf("}");
  const code = `
    func application(_ application: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken deviceToken: Data) {
        NotificationCenter.default.post(name: .capacitorDidRegisterForRemoteNotifications, object: deviceToken)
    }

    func application(_ application: UIApplication, didFailToRegisterForRemoteNotificationsWithError error: Error) {
        NotificationCenter.default.post(name: .capacitorDidFailToRegisterForRemoteNotifications, object: error)
    }
`;
  fs.writeFileSync(delegate, `${text.slice(0, end).trimEnd()}\n${code}}\n`);
}
say("Notifications, app code: ready");

// 3. The Push Notifications permission in the Xcode project
const project = at("App.xcodeproj", "project.pbxproj");
if (!fs.existsSync(project)) stop("Can't find the Xcode project file.");
text = fs.readFileSync(project, "utf8");
const already = text.match(/CODE_SIGN_ENTITLEMENTS = "?([^";]+)"?;/);
const file = already ? already[1] : "App/App.entitlements";
const full = at(file);
const line = "\t<key>aps-environment</key>\n\t<string>development</string>\n"; // Xcode switches this to production when you upload
if (!fs.existsSync(full)) {
  fs.writeFileSync(full, `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n<dict>\n${line}</dict>\n</plist>\n`);
} else {
  const ent = fs.readFileSync(full, "utf8");
  if (!ent.includes("aps-environment")) {
    fs.writeFileSync(full, /<dict\s*\/>/.test(ent) ? ent.replace(/<dict\s*\/>/, `<dict>\n${line}</dict>`) : ent.replace(/<\/dict>(?![\s\S]*<\/dict>)/, `${line}</dict>`));
  }
}
// Both the test build and the uploaded build have to point at that file
const fixed = text.replace(/buildSettings = \{[\s\S]*?\n\t\t\t\};/g, (block) =>
  block.includes("INFOPLIST_FILE = App/Info.plist;") && !block.includes("CODE_SIGN_ENTITLEMENTS")
    ? block.replace("INFOPLIST_FILE = App/Info.plist;", `CODE_SIGN_ENTITLEMENTS = ${file};\n\t\t\t\tINFOPLIST_FILE = App/Info.plist;`)
    : block);
if (!fixed.includes("CODE_SIGN_ENTITLEMENTS")) stop("Couldn't switch on Push Notifications in the Xcode project.");
if (fixed !== text) fs.writeFileSync(project, fixed);
say("Notifications, Xcode permission: ready");

// 4. The app ID has to match the one Apple has
const ids = [...new Set([...fixed.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = "?([^";]+)"?;/g)].map((m) => m[1]))];
if (ids.includes("com.cosng.eggdelivery")) say("App ID: com.cosng.eggdelivery");
else console.warn(`\n  CHECK THIS: the app ID in Xcode is ${ids.join(", ")}.\n  In Xcode, open App > Signing & Capabilities and set Bundle Identifier to com.cosng.eggdelivery\n`);

// 5. The splash screen picture
const splash = at("App", "Assets.xcassets", "Splash.imageset");
if (fs.existsSync("resources/splash-ios.png") && fs.existsSync(path.join(splash, "Contents.json"))) {
  const names = JSON.parse(fs.readFileSync(path.join(splash, "Contents.json"), "utf8")).images.map((i) => i.filename).filter(Boolean);
  names.forEach((n) => fs.copyFileSync("resources/splash-ios.png", path.join(splash, n)));
  if (names.length) say("Splash screen: ready");
  else console.warn("  CHECK THIS: the splash screen in Xcode has no pictures to replace.");
} else console.warn("  CHECK THIS: couldn't find the splash screen in Xcode.");

// 6. A shared build scheme, so Xcode Cloud knows what to build
const scheme = at("App.xcodeproj", "xcshareddata", "xcschemes", "App.xcscheme");
if (!fs.existsSync(scheme)) {
  const target = fixed.match(/([0-9A-F]{24}) \/\* App \*\/ = \{\s*isa = PBXNativeTarget;/);
  if (!target) stop("Can't find the app inside the Xcode project.");
  const app = (pad) => `${pad}<BuildableReference\n${pad}   BuildableIdentifier = "primary"\n${pad}   BlueprintIdentifier = "${target[1]}"\n${pad}   BuildableName = "App.app"\n${pad}   BlueprintName = "App"\n${pad}   ReferencedContainer = "container:App.xcodeproj">\n${pad}</BuildableReference>`;
  const run = `      <BuildableProductRunnable runnableDebuggingMode = "0">\n${app("         ")}\n      </BuildableProductRunnable>`;
  fs.mkdirSync(path.dirname(scheme), { recursive: true });
  fs.writeFileSync(scheme, `<?xml version="1.0" encoding="UTF-8"?>
<Scheme LastUpgradeVersion = "1600" version = "1.7">
   <BuildAction parallelizeBuildables = "YES" buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry buildForTesting = "YES" buildForRunning = "YES" buildForProfiling = "YES" buildForArchiving = "YES" buildForAnalyzing = "YES">
${app("            ")}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" shouldUseLaunchSchemeArgsEnv = "YES">
   </TestAction>
   <LaunchAction buildConfiguration = "Debug" selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB" selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB" launchStyle = "0" useCustomWorkingDirectory = "NO" ignoresPersistentStateOnLaunch = "NO" debugDocumentVersioning = "YES" debugServiceExtension = "internal" allowLocationSimulation = "YES">
${run}
   </LaunchAction>
   <ProfileAction buildConfiguration = "Release" shouldUseLaunchSchemeArgsEnv = "YES" savedToolIdentifier = "" useCustomWorkingDirectory = "NO" debugDocumentVersioning = "YES">
${run}
   </ProfileAction>
   <AnalyzeAction buildConfiguration = "Debug">
   </AnalyzeAction>
   <ArchiveAction buildConfiguration = "Release" revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`);
}
say("Online builds: ready");
