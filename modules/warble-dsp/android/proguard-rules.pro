# Release (R8) keep rules shipped with the module (consumerProguardFiles in build.gradle).
#
# src/main/cpp/jni.cpp reaches back into Kotlin BY NAME: renderWav() calls
# GetMethodID(listener class, "onProgress", "(D)V"). With nothing kept, R8 dropped the interface method and renamed the
# lambda's, so the lookup failed, renderToWav rejected and every Studio "Save" said "Couldn't save" in the release APK
# (A13, 13a053c), while debug builds (no R8) saved fine. Any new by-name lookup in the C++ needs its rule here
# (src/engine/__tests__/r8Contract.test.ts checks it).
-keep interface com.mandaglobalvn.warblebox.dsp.WarbleNative$ProgressListener { *; }
-keepclassmembers class * implements com.mandaglobalvn.warblebox.dsp.WarbleNative$ProgressListener {
  void onProgress(double);
}
# The JNI entry points are bound by their Java_..._WarbleNative_<name> symbols.
-keep class com.mandaglobalvn.warblebox.dsp.WarbleNative { native <methods>; }
