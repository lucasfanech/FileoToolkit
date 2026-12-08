# FFmpegKit (JNI)
-keep class com.antonkarpenko.ffmpegkit.** { *; }
-keep class com.arthenica.ffmpegkit.** { *; }
# Syncfusion / pdfrx : rien de spécial. ML Kit et Play Services fournissent leurs règles.
-dontwarn com.google.android.play.core.**
# WorkManager (Room) : la base est créée par réflexion via son constructeur sans argument.
-keep class * extends androidx.room.RoomDatabase { <init>(); }
