// Adds the line iPhones require before an app may use Face ID. Safe to run again.
import fs from "node:fs";

const file = process.argv[2] || "ios/App/App/Info.plist";
if (!fs.existsSync(file)) {
  console.error(`Not found: ${file}. Run this on the Mac, inside the egg-delivery folder.`);
  process.exit(1);
}
const text = fs.readFileSync(file, "utf8");
if (text.includes("NSFaceIDUsageDescription")) {
  console.log("Face ID is already set up.");
} else {
  const end = text.lastIndexOf("</dict>");
  if (end < 0) {
    console.error("Could not read Info.plist. Send this message to Claude.");
    process.exit(1);
  }
  fs.writeFileSync(file, `${text.slice(0, end)}\t<key>NSFaceIDUsageDescription</key>\n\t<string>Open Admin quickly without typing your PIN.</string>\n${text.slice(end)}`);
  console.log("Face ID is set up.");
}
