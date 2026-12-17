# ProGuard rules for CHAPAR Messenger

# Keep JavaScript Interface methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

-keep class io.github.abolfazlrwm.chapar.WebAppInterface {
    *;
}

-keep class io.github.abolfazlrwm.chapar.UpdateHelper {
    *;
}

# Keep native callbacks
-keepattributes *Annotation*
-keepattributes JavascriptInterface
