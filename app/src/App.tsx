import { useState } from "react";
import { AutoLock } from "./AutoLock";
import { VaultContext } from "./context";
import { isCorrect } from "./grading";
import { pickNext, type Plan } from "./picker";
import { loadProgress, saveProgress, type Progress, type Quiz } from "./progress";
import { DEFAULTS, Home } from "./screens/Home";
import { Login } from "./screens/Login";
import { QuizScreen } from "./screens/QuizScreen";
import { Results } from "./screens/Results";
import { openVault, type Vault } from "./vault";

type Screen = "home" | "quiz" | "results";

/** Everything readable is held only here, in memory: reloading or closing the page locks it again. */
interface Session {
  vault: Vault;
  progress: Progress;
}

function only<T>(items: Record<string, T> | undefined, id: string) {
  return items && id in items ? { [id]: items[id] } : {};
}

export function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [finished, setFinished] = useState<Quiz | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [choices, setChoices] = useState(DEFAULTS);

  if (!session)
    return (
      <Login
        timedOut={timedOut}
        onSubmit={async (password) => {
          const vault = await openVault(password);
          const progress = await loadProgress(vault);
          setScreen("home");
          setSession({ vault, progress });
        }}
      />
    );

  const { vault, progress } = session;
  const update = (next: Progress) => {
    setSession({ vault, progress: next });
    void saveProgress(vault, next);
  };
  const start = (ids: string[]) => {
    update({ ...progress, quiz: { ids, given: [] } });
    setScreen("quiz");
  };
  const startPlan = (plan: Plan) => {
    const first = pickNext(vault.questions, plan, [], progress);
    if (!first) return;
    update({ ...progress, quiz: { ids: [first], given: [], plan } });
    setScreen("quiz");
  };
  const lock = (idle: boolean) => {
    setTimedOut(idle);
    vault.close();
    setFinished(null);
    setSession(null);
  };

  const quiz = progress.quiz;
  let content;
  if (screen === "quiz" && quiz)
    content = (
      <QuizScreen
        quiz={quiz}
        onAnswer={(given) => {
          const question = vault.questions.get(quiz.ids[quiz.given.length])!;
          const results = { ...progress.results, [question.id]: isCorrect(question, given) };
          const { plan, notes, drawings } = quiz;
          let ids = quiz.ids;
          if (plan && (!plan.total || ids.length < plan.total)) {
            const following = pickNext(vault.questions, plan, ids, { results, quiz });
            if (following) ids = [...ids, following];
          }
          update({
            results,
            quiz: {
              ...quiz,
              ids,
              given: [...quiz.given, given],
              draft: "",
              notes: only(notes, question.id),
              drawings: only(drawings, question.id),
            },
          });
        }}
        onDraft={(draft) => update({ ...progress, quiz: { ...quiz, draft } })}
        onNote={(id, note) => update({ ...progress, quiz: { ...quiz, notes: { ...quiz.notes, [id]: note } } })}
        onDrawing={(id, drawing) =>
          update({ ...progress, quiz: { ...quiz, drawings: { ...quiz.drawings, [id]: drawing } } })
        }
        onFinish={() => {
          const ids = quiz.ids.slice(0, quiz.given.length); // an unlimited quiz ends at an unanswered question
          setFinished({ ...quiz, ids });
          update({ ...progress, quiz: null });
          setScreen(ids.length ? "results" : "home");
        }}
        onExit={() => setScreen("home")}
      />
    );
  else if (screen === "results" && finished)
    content = <Results quiz={finished} onRetry={start} onHome={() => setScreen("home")} />;
  else
    content = (
      <Home
        progress={progress}
        choices={choices}
        onChoose={setChoices}
        onStart={startPlan}
        onContinue={() => setScreen("quiz")}
        onLock={() => lock(false)}
      />
    );

  return (
    <VaultContext value={vault}>
      <AutoLock onLock={() => lock(true)} />
      {content}
    </VaultContext>
  );
}
