import { Bubbles } from "./Login";

/** Asks once whose progress it is that was saved on this device before there were accounts. */
export function Claim(props: { count: number; name: string; onAnswer: (theirs: boolean) => void }) {
  return (
    <main className="login">
      <Bubbles />
      <h1>Is this yours?</h1>
      <p className="muted">
        This device has earlier progress on {props.count} question{props.count === 1 ? "" : "s"}. Is it from you,{" "}
        {props.name}?
      </p>
      <div className="claim">
        <button className="secondary" onClick={() => props.onAnswer(false)}>
          Not mine
        </button>
        <button className="primary" onClick={() => props.onAnswer(true)}>
          Yes, keep it
        </button>
      </div>
    </main>
  );
}
