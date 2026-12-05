# Security

agents-wrapped reads private files: your agents' session logs. Treat any way it could leak them as a security issue, for example:

- private data (prompt text, project names, paths, account ids) reaching a downloaded card, `--json` output, or the gallery
- a network call the user didn't ask for
- a log file crafted to make the story page run code
- `keep-logs` damaging a settings file

## Reporting

Please report privately through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Don't open a public issue for these.

You'll get a reply within a week. Fixes ship as a new npm release, with credit if you want it.
