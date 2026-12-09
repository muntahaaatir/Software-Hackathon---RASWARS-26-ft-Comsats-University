# RepoLens: what changed in this pass

Apply with `git apply repolens-fixes.patch` on `main`, or copy the files from the zip.
Run `npm test` (40 tests) and `npm start` afterwards.

## Chatbot (js/analysis.js)

- **"Why" answers.** A reason is given only when the commit that did the thing asked about
  states one. Before, "Why was PostgreSQL chosen?" was answered with the reason from an
  unrelated commit that happened to mention "database". Now it says the repository does not
  explain it and lists the closest commits.
- **Reasons are quoted as whole sentences**, not from the word "because" onward.
- **Selection-aware.** "What changed here?", "Which branches contain it?" and "What does this
  commit do?" now answer about the selected commit, range or module. The last two used to
  return a Git glossary entry or a generic branch list.
- **"What is this repository about?"** (the first suggested question) returned the glossary
  definition of "repository". It now gives the project overview.
- **"Who added X?"** names the author of the commit that introduced X.
- **"When was X removed?"** reads real file deletions and says if the file came back.
- **Deleted branches.** "What did the orders branch bring in?" is answered from the merge
  commit even when the branch no longer exists.
- **"When was this file added?"** follows renames back to the commit that created it.
- **Module history.** "What changed in the pages module over time?" lists its commits,
  authors and most-changed files.
- **"Which module is used the most?"** and **"What does the mailer depend on?"** (a file
  named loosely) are answered from the dependency data.
- **Statistics answers carry commit references.**
- **The dependency model is loaded before answering**, so module questions work when the
  chat is opened first.

## AI guard (js/analysis.js, js/explore.js)

- Every commit id and file path in an AI answer is checked. Paths are now checked too, and
  files that existed earlier in the history count as real.
- An AI answer with any invented reference is discarded and the built-in answer is shown,
  with a note saying why.
- An AI answer that cites nothing gets a "Sources" line from the evidence it was given.

## Git engine (server.js, js/core.js)

- New `search` action: commits whose changes contain a piece of text (`git log -S`, all
  branches). The chat uses it when no commit message or file name matches.
- The default Gemini model was `gemini-2.0-flash`, which Google has shut down. It is now
  the `gemini-flash-latest` alias, and `GEMINI_MODEL` is accepted.

## Explanations and ranges

- A range between two commits on different branches now says so, and says how many commits
  on the other side are left out.
- Without an endpoint diff, a file deleted and re-added was reported as removed, renames
  were lost and merges were counted twice. Fixed.
- Lockfiles left out of line counts are listed under "Not fully analysed".
- The Compare tab orders two commits by ancestry and shows reasons and "not analysed" notes.

## Additional features

- Reading plan: the history tour showed the four newest merges under "key merges". It now
  shows the merges that brought in the most commits.
- Snapshot: one Arduino file no longer makes a web project "an electronics project".
- "How do I undo a commit?" returns the step-by-step fix.

## Limits, layout, docs

- One size limit, 200 MB, in both modes (an error message used to say 1 GB).
- The History tab no longer overflows on phone screens.
- README: evaluation notes, the three additional features to be assessed, 40 tests.
- CLI (`cli/backend.py`): the explain prompt no longer asks for a "likely purpose", and
  "when was this introduced" searches all branches oldest-first. Not run here.

## Not done here

- GitHub-API mode (what the Vercel site uses) could not be exercised against GitHub from
  this environment. The changes to it are small, but test it once after deploying.
- No real AI model was called. The AI path was tested with a stand-in server.
- Accounts and class codes still live in the browser only (the README says so).
