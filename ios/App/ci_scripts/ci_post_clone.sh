#!/bin/sh
# Xcode Cloud runs this after it downloads the code and before it builds the
# iPhone app. It does what "npm run ios" does on the Mac.
set -e
cd "${CI_PRIMARY_REPOSITORY_PATH:-$(dirname "$0")/../../..}"

echo "== Installing Node"
export HOMEBREW_NO_AUTO_UPDATE=1 HOMEBREW_NO_INSTALL_CLEANUP=1
command -v node >/dev/null 2>&1 || brew install node

echo "== Installing the app's packages"
npm config set maxsockets 3 # Apple's network drops npm when it opens many connections
npm ci --no-audit --no-fund || npm ci --no-audit --no-fund

echo "== Building the app"
npm run build
npx cap sync ios
node scripts/ios-setup.mjs

# Xcode Cloud only uses the exact package versions listed in Package.resolved.
# Let it work them out itself, so a plugin update can't break the build.
echo "== Finding the iPhone packages"
defaults write com.apple.dt.Xcode IDEPackageOnlyUseVersionsFromResolvedFile -bool NO
defaults write com.apple.dt.Xcode IDEDisableAutomaticPackageResolution -bool NO
xcodebuild -resolvePackageDependencies -project ios/App/App.xcodeproj -scheme App
echo "== Ready to build"
