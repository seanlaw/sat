import { useEffect, useRef, useState } from "react";
import { currentAccount, rememberAdmin, signOut, type Account } from "./account";
import { AutoLock, IDLE_MINUTES } from "./AutoLock";
import { NotApproved } from "./cloud";
import { VaultContext } from "./context";
import { WrongPassword } from "./crypto";
import { ONLINE } from "./firebase";
import { isCorrect } from "./grading";
import { pickNext, type Plan } from "./picker";
import { merge, remember, toggleLater, type Progress, type Quiz } from "./progress";
import { Claim } from "./screens/Claim";
import { History } from "./screens/History";
import { DEFAULTS, Home } from "./screens/Home";
import { Login } from "./screens/Login";
import { QuizScreen } from "./screens/QuizScreen";
import { Results } from "./screens/Results";
import { SignIn } from "./screens/SignIn";
import { Students } from "./screens/Students";
import { Stopwatch } from "./stopwatch";
import { deviceStore, isAdmin, onlineStore, settleClaim, unclaimed, type Store } from "./store";
import { noteWrongPassword, sendTries } from "./tries";
import { openVault, type Vault } from "./vault";

type Screen = "home" | "quiz" | "results" | "history" | "students";

/** Everything readable is held only here, in memory: reloading or closing the page locks it again. */
interface Session {
  vault: Vault;
  store: Store;
  progress: Progress;
  /** Progress from before there were accounts, which may be this student's. */
  claim: Progress | null;
}

function only<T>(items: Record<string, T> | undefined, id: string) {
  return items && id in items ? { [id]: items[id] } : {};
}

/** Throws NotApproved, unless the account may use the quiz. */
async function checkAccess(account: Account): Promise<Account> {
  try {
    const admin = await isAdmin(account);
    rememberAdmin(account, admin);
    return { ...account, admin };
  } catch (error) {
    if (error instanceof NotApproved || account.admin === undefined) throw error;
    return account; // no connection, but approved before
  }
}

export function App({ signInProblem }: { signInProblem: string }) {
  const [account, setAccount] = useState(currentAccount);
  const [session, setSession] = useState<Session | null>(null);
  const [screen, setScreen] = useState<Screen>("home");
  const [finished, setFinished] = useState<Quiz | null>(null);
  const [timedOut, setTimedOut] = useState(false);
  const [choices, setChoices] = useState(DEFAULTS);
  const watch = useRef(new Stopwatch()).current;

  const store = session?.store;
  useEffect(() => {
    // The page may not come back, so this is the time to send what is waiting.
    const leave = () => document.hidden && void store?.flush();
    const back = () => void store?.flush();
    document.addEventListener("visibilitychange", leave);
    addEventListener("online", back);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      removeEventListener("online", back);
    };
  }, [store]);

  if (ONLINE && !account) return <SignIn problem={signInProblem} />;

  const logOut = () => {
    signOut();
    setAccount(null);
    setTimedOut(false);
  };

  if (!session)
    return (
      <Login
        timedOut={timedOut}
        account={ONLINE ? account : null}
        onLogOut={logOut}
        onSubmit={async (password) => {
          const vault = await openVault(password).catch((error) => {
            if (ONLINE && error instanceof WrongPassword) void noteWrongPassword(account!);
            throw error;
          });
          let store = deviceStore(vault);
          let claim: Progress | null = null;
          if (ONLINE) {
            const student = await checkAccess(account!);
            setAccount(student);
            store = onlineStore(vault, student);
            void sendTries(student);
            claim = await unclaimed(vault, student);
          }
          const progress = await store.load();
          watch.ms = progress.quiz?.spent ?? 0;
          setScreen("home");
          setSession({ vault, store, progress, claim });
        }}
      />
    );

  const { vault, progress } = session;
  const save = (next: Progress) => {
    const stamped = { ...next, saved: Date.now() };
    if (stamped.quiz) stamped.quiz = { ...stamped.quiz, spent: watch.ms };
    session.store.save(stamped);
    return stamped;
  };
  const update = (next: Progress) => setSession({ ...session, progress: save(next) });
  const begin = (quiz: Quiz) => {
    watch.ms = 0;
    update({ ...progress, quiz });
    setScreen("quiz");
  };
  const startPlan = (plan: Plan) => {
    const first = pickNext(vault.questions, plan, [], progress);
    if (first) begin({ ids: [first.id], given: [], plan });
  };
  const lock = (idle: boolean) => {
    if (screen === "quiz" && progress.quiz) {
      if (idle) watch.ms = Math.max(0, watch.ms - IDLE_MINUTES * 60_000); // nobody was there
      save(progress);
    }
    void session.store.flush();
    setTimedOut(idle);
    vault.close();
    setFinished(null);
    setSession(null);
  };

  const quiz = progress.quiz;
  let content;
  if (session.claim)
    content = (
      <Claim
        count={Object.keys(session.claim.results).length}
        name={account!.name}
        onAnswer={(theirs) => {
          settleClaim(account!, theirs);
          const old = session.claim!;
          let next = progress;
          if (theirs) {
            next = save(merge(old, progress));
            if (!next.quiz) next = save({ ...next, quiz: old.quiz });
            for (const [id, correct] of Object.entries(old.results)) session.store.record({ id, at: 0, correct });
          }
          setSession({ ...session, progress: next, claim: null });
        }}
      />
    );
  else if (screen === "quiz" && quiz)
    content = (
      <QuizScreen
        quiz={quiz}
        watch={watch}
        onPause={() => update(progress)}
        onAnswer={(given) => {
          watch.tick();
          const question = vault.questions.get(quiz.ids[quiz.given.length])!;
          const correct = isCorrect(question, given);
          const at = Date.now();
          session.store.record({
            id: question.id,
            at,
            correct,
            given,
            seconds: Math.round(watch.ms / 1000),
          });
          watch.ms = 0;
          const results = { ...progress.results, [question.id]: correct };
          const past = remember(progress.past, { id: question.id, at, given });
          const { plan, notes, drawings, highlights } = quiz;
          let { ids, revisits = [] } = quiz;
          if (plan && (!plan.total || ids.length < plan.total)) {
            const following = pickNext(vault.questions, plan, ids, { results, past, quiz }, revisits);
            if (following?.revisit) revisits = [...revisits, ids.length];
            if (following) ids = [...ids, following.id];
          }
          update({
            results,
            past,
            quiz: {
              ...quiz,
              ids,
              revisits,
              given: [...quiz.given, given],
              draft: "",
              notes: only(notes, question.id),
              drawings: only(drawings, question.id),
              highlights: only(highlights, question.id),
            },
          });
        }}
        onDraft={(draft) => update({ ...progress, quiz: { ...quiz, draft } })}
        onNote={(id, note) => update({ ...progress, quiz: { ...quiz, notes: { ...quiz.notes, [id]: note } } })}
        onDrawing={(id, drawing) =>
          update({ ...progress, quiz: { ...quiz, drawings: { ...quiz.drawings, [id]: drawing } } })
        }
        onHighlight={(id, spans) =>
          update({ ...progress, quiz: { ...quiz, highlights: { ...quiz.highlights, [id]: spans } } })
        }
        onFinish={() => {
          const ids = quiz.ids.slice(0, quiz.given.length); // an unlimited quiz ends at an unanswered question
          setFinished({ ...quiz, ids });
          update({ ...progress, quiz: null });
          setScreen(ids.length ? "results" : "home");
        }}
        onExit={() => {
          update(progress);
          setScreen("home");
        }}
      />
    );
  else if (screen === "results" && finished)
    content = (
      <Results quiz={finished} onRetry={(ids) => begin({ ids, given: [] })} onHome={() => setScreen("home")} />
    );
  else if (screen === "history")
    content = (
      <History
        progress={progress}
        section={choices.section}
        onToggleLater={(id) => update({ ...progress, later: toggleLater(progress.later, id) })}
        onBack={() => setScreen("home")}
      />
    );
  else if (screen === "students" && account?.admin)
    content = <Students account={account} flush={session.store.flush} onHome={() => setScreen("home")} />;
  else
    content = (
      <Home
        progress={progress}
        choices={choices}
        onChoose={setChoices}
        onStart={startPlan}
        onContinue={() => setScreen("quiz")}
        onHistory={() => setScreen("history")}
        onStudents={account?.admin ? () => setScreen("students") : undefined}
        account={ONLINE ? account : null}
        onLogOut={() => {
          lock(false); // sends what is waiting; without a connection it stays here until the next sign-in
          logOut();
        }}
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
