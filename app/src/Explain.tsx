import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { VaultContext } from "./context";
import type { Question } from "./questions";
import { figuresOf, tutorLink, type NamedFigure } from "./tutor";
import type { Vault } from "./vault";

/** One picture of all figures, each under its name, because only one can be copied. */
async function drawFigures(vault: Vault, figures: NamedFigure[]) {
  const images = await Promise.all(
    figures.map(async ({ path }) => {
      const image = new Image();
      image.src = await vault.figure(path);
      await image.decode();
      return image;
    }),
  );
  const label = 44;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(260, ...images.map((image) => image.naturalWidth)) + 40;
  canvas.height = images.reduce((height, image) => height + label + image.naturalHeight + 20, 0);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.fillStyle = "#000";
  context.font = "600 24px system-ui, sans-serif";
  let y = 0;
  images.forEach((image, i) => {
    context.fillText(figures[i].name, 20, y + 32);
    context.drawImage(image, 20, y + label);
    y += label + image.naturalHeight + 20;
  });
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("The figure could not be drawn"))), "image/png"),
  );
}

/** Opens Claude with the question. A link cannot hold a picture, so figures are copied for pasting. */
export function Explain({ question, given }: { question: Question; given: string | undefined }) {
  const vault = useContext(VaultContext)!;
  const { prompt, url } = useMemo(() => tutorLink(question, given), [question, given]);
  const figures = useMemo(() => figuresOf(question), [question]);
  const picture = useRef<Promise<Blob>>(undefined);
  const [note, setNote] = useState("");

  useEffect(() => {
    setNote("");
    // Drawn beforehand, because the page may be paused as soon as Claude opens.
    picture.current = figures.length ? drawFigures(vault, figures) : undefined;
    picture.current?.catch(() => {});
  }, [vault, figures]);

  async function copy() {
    try {
      if (picture.current) {
        await navigator.clipboard.write([new ClipboardItem({ "image/png": picture.current })]);
        setNote("The figure is copied. Paste it into the chat before you send.");
      } else {
        await navigator.clipboard.writeText(prompt);
        setNote("If the chat opens empty, paste: the question is copied.");
      }
    } catch {
      setNote(figures.length ? "The figure couldn’t be copied. Add a screenshot of it to the chat." : "");
    }
  }

  return (
    <>
      <a className="secondary" href={url} target="_blank" rel="noopener noreferrer" onClick={() => void copy()}>
        Explain
      </a>
      <p className="note" role="status">
        {note}
      </p>
    </>
  );
}
