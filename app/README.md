# SAT quiz

A React app for practising the questions in `encrypted/`. It asks for the password,
decrypts everything in the browser, and has no server.

- The site holds only encrypted questions and figures. The PDFs and the equation table are not in it.
- The password is the one in `GITHUB_SAT_DECRYPTION_KEY`. The app, the build and GitHub never need to know it.
- Questions whose explanation names a different choice than the listed answer are left out.
- Reloading or closing the page, tapping Lock, or 10 minutes without activity locks the app.
- Explain opens a new chat on Claude.ai with the question, its answer and tutoring instructions filled in
  (`src/tutor.ts`). This is the only time question text leaves the app, and only when the button is tapped.
  Links cannot hold pictures, so figures are copied for pasting into the chat.
- The layout follows the window: one column on a phone, the scratch space beside the question on a desktop
  or an iPad on its side (`src/media.ts`). With a mouse, the on-screen number keys are left out.
- With difficulty All, a right answer leads to a harder question and a wrong one to an easier one
  (`src/picker.ts`). It goes by a difficulty score that `src/difficulty.py` estimates for every question.
- The calculator is Desmos in a frame. It loads from desmos.com when first opened and cannot see the question.
- Progress, scratch notes and drawings are stored on the device only, encrypted with the same key.

`src/crypto.ts` reads the format defined in `src/encrypt_files.py` at the top of this repository.

## Run it

Needs Node 24.

    npm ci
    npm run dev      # http://localhost:5173
    npm test
    npm run build    # writes dist, and stops if it holds a file that is not encrypted

## Publish it

`.github/workflows/pages.yml` tests, builds and publishes on every push to `main`. It needs
Settings > Pages > Source set to "GitHub Actions" once.
