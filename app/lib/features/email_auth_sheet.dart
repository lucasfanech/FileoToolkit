import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../core/api.dart';
import '../core/email_auth.dart';
import '../core/state.dart';
import '../engines/types.dart';
import '../ui/theme.dart';
import '../ui/widgets.dart';

/// Connexion, création de compte ou mot de passe oublié par e-mail (Firebase Auth).
/// Renvoie true si une session Fileo est ouverte.
Future<bool> showEmailAuthSheet(BuildContext context) async {
  final r = await showModalBottomSheet<bool>(
    context: context,
    isScrollControlled: true,
    showDragHandle: true,
    builder: (c) => Padding(padding: EdgeInsets.only(bottom: MediaQuery.viewInsetsOf(c).bottom), child: const _EmailAuthSheet()),
  );
  return r ?? false;
}

enum _Mode { signIn, signUp, reset }

class _EmailAuthSheet extends ConsumerStatefulWidget {
  const _EmailAuthSheet();
  @override
  ConsumerState<_EmailAuthSheet> createState() => _EmailAuthSheetState();
}

class _EmailAuthSheetState extends ConsumerState<_EmailAuthSheet> {
  final _email = TextEditingController();
  final _password = TextEditingController();
  _Mode _mode = _Mode.signIn;
  bool _busy = false;
  String? _error;
  String? _info;
  String? _pendingToken;

  @override
  void dispose() {
    _email.dispose();
    _password.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() fn) async {
    setState(() {
      _busy = true;
      _error = null;
      _info = null;
    });
    try {
      await fn();
    } on ToolError catch (e) {
      if (mounted) setState(() => _error = e.code);
    } on Object {
      if (mounted) setState(() => _error = 'generic');
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    final t = ref.read(tProvider);
    final lang = ref.read(settingsProvider).lang;
    final email = _email.text.trim();
    switch (_mode) {
      case _Mode.reset:
        await _run(() async {
          await EmailAuth.sendPasswordReset(email, lang);
          setState(() => _info = t('auth.resetSent', {'email': email}));
        });
      case _Mode.signUp:
        await _run(() async {
          _pendingToken = await EmailAuth.signUp(email, _password.text, lang);
          setState(() {
            _info = t('auth.verifySent', {'email': email});
            _mode = _Mode.signIn;
          });
        });
      case _Mode.signIn:
        await _run(() async {
          final token = await EmailAuth.signIn(email, _password.text, lang);
          try {
            await ref.read(sessionProvider.notifier).signInFirebase(token);
            if (mounted) Navigator.pop(context, true);
          } on ApiError catch (e) {
            if (e.code == 'email_not_verified') _pendingToken = token;
            rethrow;
          }
        });
    }
  }

  @override
  Widget build(BuildContext context) {
    final t = ref.watch(tProvider);
    final p = context.pal;
    final lang = ref.watch(settingsProvider).lang;
    void go(_Mode m) => setState(() {
          _mode = m;
          _error = null;
          _info = null;
        });
    return SafeArea(
      child: SingleChildScrollView(
        padding: const EdgeInsets.fromLTRB(24, 0, 24, 24),
        child: AutofillGroup(
          child: Column(mainAxisSize: MainAxisSize.min, crossAxisAlignment: CrossAxisAlignment.stretch, children: [
            Text(t('modal.login.email'), style: Theme.of(context).textTheme.titleLarge, textAlign: TextAlign.center),
            const SizedBox(height: 16),
            TextField(
              controller: _email,
              keyboardType: TextInputType.emailAddress,
              autofillHints: const [AutofillHints.email],
              autocorrect: false,
              decoration: InputDecoration(labelText: t('auth.email')),
            ),
            if (_mode != _Mode.reset) ...[
              const SizedBox(height: 12),
              TextField(
                controller: _password,
                obscureText: true,
                autofillHints: [_mode == _Mode.signUp ? AutofillHints.newPassword : AutofillHints.password],
                decoration: InputDecoration(labelText: t('auth.password'), helperText: _mode == _Mode.signUp ? t('auth.passwordHint') : null),
                onSubmitted: (_) => _submit(),
              ),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: _busy
                  ? const SizedBox.square(dimension: 18, child: CircularProgressIndicator(strokeWidth: 2))
                  : Text(t(switch (_mode) { _Mode.signUp => 'auth.signUp', _Mode.reset => 'auth.sendReset', _Mode.signIn => 'auth.signIn' })),
            ),
            if (_error != null) ...[
              const SizedBox(height: 10),
              Text(errorText(t, ToolError(_error!)), style: TextStyle(color: p.dangerInk)),
            ],
            if (_info != null) ...[
              const SizedBox(height: 10),
              Text(_info!, style: TextStyle(color: p.localInk)),
            ],
            if (_error == 'email_not_verified' && _pendingToken != null)
              TextButton(
                onPressed: _busy
                    ? null
                    : () => _run(() async {
                          await EmailAuth.sendVerification(_pendingToken!, lang);
                          setState(() => _info = t('auth.verifySent', {'email': _email.text.trim()}));
                        }),
                child: Text(t('auth.resend')),
              ),
            const SizedBox(height: 8),
            if (_mode == _Mode.signIn) ...[
              TextButton(onPressed: () => go(_Mode.signUp), child: Text(t('auth.noAccount'))),
              TextButton(onPressed: () => go(_Mode.reset), child: Text(t('auth.forgot'))),
            ] else
              TextButton(onPressed: () => go(_Mode.signIn), child: Text(t('auth.haveAccount'))),
          ]),
        ),
      ),
    );
  }
}
