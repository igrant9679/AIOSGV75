"use client";

import { useEffect } from "react";
import { useCrashRecover } from "@/components/CrashRecover";

/**
 * The whole app broke, Shell included: this replaces the root layout, so it brings its own <html> and plain
 * styles and depends on nothing that may be what failed. It used to be the framework's "This page couldn't load",
 * which waits for someone to press Reload; a window left open through an update sat there for hours. This one
 * loads the new version by itself when Daedalus changed under the page, and waits when it is mid-update (rule 90).
 */
const CSS = `
  html,body{height:100%;margin:0}
  body{display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f7f7f9;color:#17171c}
  .card{max-width:34rem;padding:1.5rem}
  h1{font-size:1.15rem;margin:0 0 .6rem}
  p{font-size:.85rem;line-height:1.55;margin:0 0 .8rem;color:#55555f}
  .why{font-family:ui-monospace,Consolas,monospace;font-size:.72rem;border:1px solid #d9d9e0;border-radius:.5rem;padding:.5rem .7rem;word-break:break-word}
  button{font:inherit;font-size:.8rem;padding:.4rem .8rem;border-radius:.5rem;border:1px solid #c9c9d2;background:transparent;color:inherit;cursor:pointer;margin-right:.5rem}
  @media (prefers-color-scheme: dark){body{background:#0e0e12;color:#ececf1}p{color:#a5a5b1}.why{border-color:#2c2c36}button{border-color:#3a3a46}}
`;

export default function GlobalError({ error, unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  const say = useCrashRecover(error);
  useEffect(() => {
    console.error(error);
  }, [error]);
  const busy = say.kind !== "stay";
  return (
    <html lang="en">
      <head>
        <title>Daedalus - AI Control Center</title>
        <style dangerouslySetInnerHTML={{ __html: CSS }} />
      </head>
      <body>
        <div className="card" role="alert">
          <h1>{busy ? "One moment" : "Daedalus hit a problem on this page"}</h1>
          <p>{busy ? say.text : "Nothing changed on this machine while it was open, so this is a fault in the page itself. Try again; if it keeps happening, the line below says what went wrong."}</p>
          {!busy && <p className="why">{error.digest ? `Server error ${error.digest}` : (error.message || "No message").slice(0, 400)}</p>}
          {!busy && (
            <button type="button" onClick={() => unstable_retry()}>
              Try again
            </button>
          )}
          <button type="button" onClick={() => window.location.reload()}>
            Reload the page
          </button>
        </div>
      </body>
    </html>
  );
}
