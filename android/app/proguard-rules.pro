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

# WorkManager restores queued work by class name, including after an app update.
-keep class io.github.abolfazlrwm.chapar.TransferWorker { public <init>(...); }

# Keep native callbacks
-keepattributes *Annotation*
-keepattributes JavascriptInterface
