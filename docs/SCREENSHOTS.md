# Documentation screenshots

`docs/screenshots/` is a **locally generated, git-ignored output directory**. No screenshot files are
committed to the repository or shipped with a clean clone. Screenshot paths mentioned in milestone
documents are references to files you can regenerate on your machine.

| Command | Output |
|---|---|
| `npm run web:screenshot` | Desktop captures for the eight product UI sections |
| `node tools/web/verify-ui.mjs http://127.0.0.1:3117` | Layout checks and desktop/tablet/mobile captures while validating the running web UI |
| `npm run lab:screenshots` | EL-02 demo-app screenshots |

The ignore rule is documented in `.gitignore`. Run the relevant command after starting the app if you
want local copies of the screenshots.
