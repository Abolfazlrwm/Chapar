# Chapar Android

The independent application ID is `io.github.abolfazlrwm.chapar`. This Android WebView client connects to a deployed Chapar server. It is not an upgrade for Abraneh. The repository includes the Android wrapper source; a locally verified APK is **not** part of this preview.

Use JDK 17, Android SDK 36 and the checked-in Gradle wrapper. Run `./gradlew lintDebug testDebugUnitTest assembleDebug` from this directory, or use the manual Android workflow on your own GitHub repository. The workflow's manual build is for testing. A production release needs its own signing identity and device tests, including edge-to-edge insets, background notifications, calls and downloads. Do not share debug artifacts as signed releases.

Based on [Abraneh](https://github.com/DarkPoesidon/Abraneh). The original Android MIT notice is preserved here; the rest of the project remains under the licenses in the root of the distribution.
