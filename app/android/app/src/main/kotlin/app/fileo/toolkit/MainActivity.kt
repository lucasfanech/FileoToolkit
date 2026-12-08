package app.fileo.toolkit

import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Bundle
import io.flutter.embedding.android.FlutterFragmentActivity

// FlutterFragmentActivity : requis par le scanner de documents ML Kit et Credential Manager.
class MainActivity : FlutterFragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        sanitize(intent)
        super.onCreate(savedInstanceState)
    }

    override fun onNewIntent(intent: Intent) {
        sanitize(intent)
        super.onNewIntent(intent)
    }

    // Une app qui partage un fichier sans nous en donner l'accès ferait planter
    // receive_sharing_intent (SecurityException) : on retire les URI illisibles.
    private fun sanitize(intent: Intent?) {
        if (intent == null) return
        when (intent.action) {
            Intent.ACTION_SEND -> {
                val uri = stream(intent) ?: return
                if (!readable(uri)) drop(intent)
            }
            Intent.ACTION_SEND_MULTIPLE -> {
                val uris = streams(intent) ?: return
                val ok = ArrayList(uris.filter { readable(it) })
                if (ok.size != uris.size) {
                    if (ok.isEmpty()) drop(intent)
                    else intent.putParcelableArrayListExtra(Intent.EXTRA_STREAM, ok)
                }
            }
            Intent.ACTION_VIEW -> {
                val uri = intent.data ?: return
                if (!readable(uri)) {
                    intent.data = null
                    intent.action = Intent.ACTION_MAIN
                }
            }
        }
    }

    // Plus rien à lire : on en fait un simple lancement, sinon le plugin y verrait un partage de texte vide.
    private fun drop(intent: Intent) {
        intent.removeExtra(Intent.EXTRA_STREAM)
        intent.action = Intent.ACTION_MAIN
    }

    private fun readable(uri: Uri): Boolean = try {
        contentResolver.openInputStream(uri)?.close()
        true
    } catch (e: Exception) {
        false
    }

    @Suppress("DEPRECATION")
    private fun stream(intent: Intent): Uri? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableExtra(Intent.EXTRA_STREAM)

    @Suppress("DEPRECATION")
    private fun streams(intent: Intent): ArrayList<Uri>? =
        if (Build.VERSION.SDK_INT >= 33) intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM, Uri::class.java)
        else intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM)
}
