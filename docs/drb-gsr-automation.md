# DRB GSR automation
> Retired December 2026. The reporting permissions migration closes the collector route. Use the manual Import Center. The setup below is historical.


This endpoint is separate from interactive imports. The device presents an independent, 32-byte random credential encoded as 64 lowercase hexadecimal characters. The credential has no Supabase session or role. It is accepted only by the DRB automation RPC, along with the project's ordinary publishable API key.

## Provisioning after migration approval

1. Generate the credential with a cryptographic random generator. Use Keychain Access to store it as a generic password named `TM Ops DRB GSR Automation <project-ref>.supabase.co` in the Mac user's login keychain. Keep the plaintext out of shell history, project files, logs and Git.
2. Through an authorized database session, insert only the SHA-256 digest of the credential's UTF-8 text into `pos_import_private.drb_automation_credentials.token_digest` with an active Admin UUID in `actor`. Imports are marked DRB automation in the journal. The actor UUID supplies the existing engine's audit attribution and must remain active. To revoke, set `revoked_at` for this digest. Disabling the audit actor also stops its credentials.
3. Set `TM_OPS_SUPABASE_URL` and `TM_OPS_SUPABASE_PUBLISHABLE_KEY`. The repo's installed frontend dependencies are used for parsing. Run `node scripts/drb-gsr-automation.mjs --validate <workbook>` offline. Once live imports are authorized, use `--submit` after successful collection. Test Keychain access from the same macOS user and launchd session before adding the hook.

The server uses the same lock as interactive imports and derives the request ID from the business date and original file SHA-256. An exact retry returns the original journal result. A different workbook checksum with identical saved records is a no-op. Mixed workbooks can save new location-days while listing conflicting sites under **Needs Admin Review**. A reviewer can reopen the retained local workbook through the existing manual Import Center workflow and approve corrections there.

The adapter returns success for saved and identical records. Other outcomes return a nonzero status for intervention. A network outage is retried locally and can only appear in the server journal once the database receives the request.
