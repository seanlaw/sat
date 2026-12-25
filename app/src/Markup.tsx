import katex from "katex";
import { Fragment, memo, useContext, useEffect, useState } from "react";
import { parseBlocks, type Block, type Inline } from "./parse";
import type { Section } from "./questions";
import { VaultContext } from "./context";

const KATEX_OPTIONS = { throwOnError: false, strict: false, trust: false } as const;

function Figure({ path }: { path: string }) {
  const vault = useContext(VaultContext)!;
  const [address, setAddress] = useState("");
  const [failed, setFailed] = useState(0);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    vault.figure(path).then(
      (a) => current && setAddress(a),
      () => current && setFailed(attempt + 1),
    );
    return () => {
      current = false;
    };
  }, [vault, path, attempt]);
  if (address) return <img className="figure" src={address} alt="Figure for this question" />;
  if (failed > attempt)
    return (
      <span className="figure-missing" role="button" tabIndex={0} onClick={() => setAttempt(failed)}>
        The figure didn’t load. Tap to try again.
      </span>
    );
  return <span className="figure-missing">Loading figure…</span>;
}

/** Equations wrap like text. One that has a part wider than its paragraph scrolls sideways by itself. */
function markWide(element: HTMLElement | null) {
  const box = element?.closest("p, li");
  if (!element || !box) return; // in a table, which scrolls as a whole
  const measure = () => {
    const parts = [...element.querySelectorAll<HTMLElement>(".katex-base")];
    if (parts.some((part) => part.offsetWidth > box.clientWidth)) element.classList.add("wide");
  };
  measure();
  void document.fonts.ready.then(measure); // the math fonts load when first used, and change the width
}

function Nodes({ nodes, section }: { nodes: Inline[]; section: Section }) {
  return nodes.map((node, i) => {
    switch (node.type) {
      case "text":
        return <Fragment key={i}>{node.text}</Fragment>;
      case "math":
        return (
          <span
            key={i}
            className="math"
            ref={markWide}
            dangerouslySetInnerHTML={{ __html: katex.renderToString(node.latex, KATEX_OPTIONS) }}
          />
        );
      case "figure":
        return <Figure key={node.path} path={`${section}/${node.path}`} />;
      default: {
        const Tag = node.type;
        return (
          <Tag key={i}>
            <Nodes nodes={node.children} section={section} />
          </Tag>
        );
      }
    }
  });
}

function BlockView({ block, section }: { block: Block; section: Section }) {
  if (block.type === "table")
    return (
      <div className="table">
        <table>
          <thead>
            <tr>
              {block.head.map((cell, i) => (
                <th key={i}>
                  <Nodes nodes={cell} section={section} />
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {block.rows.map((row, i) => (
              <tr key={i}>
                {row.map((cell, j) => (
                  <td key={j}>
                    <Nodes nodes={cell} section={section} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  if (block.type === "list") {
    const items = block.items.map((item, i) => (
      <li key={i}>
        <Nodes nodes={item} section={section} />
      </li>
    ));
    return block.ordered ? <ol start={block.start}>{items}</ol> : <ul>{items}</ul>;
  }
  return (
    <p>
      {block.lines.map((line, i) => (
        <Fragment key={i}>
          {i > 0 && <br />}
          <Nodes nodes={line} section={section} />
        </Fragment>
      ))}
    </p>
  );
}

export const Markup = memo(function Markup({ text, section }: { text: string; section: Section }) {
  return (
    <div className="markup">
      {parseBlocks(text).map((block, i) => (
        <BlockView key={i} block={block} section={section} />
      ))}
    </div>
  );
});
