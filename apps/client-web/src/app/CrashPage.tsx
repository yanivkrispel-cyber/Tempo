import { useEffect, useRef } from "react";
import { Button, ButtonLink, cx, Icon } from "../shared/design-system";

/**
 * What a screen's script error shows in place of React Router's own English page with the error's stack. As a route's
 * `errorElement` it goes away when the address changes, so the frame's tabs lead out of it. The error itself is
 * already in the browser's console.
 */
export function CrashPage({ inFrame = false }: { inFrame?: boolean }) {
  const title = useRef<HTMLHeadingElement>(null);
  useEffect(() => title.current?.focus(), []);
  return (
    <main className={cx("tp-page tp-page--center", inFrame && "tp-page--tabbar")}>
      <div className="tp-empty">
        <Icon name="info" />
        <h1 ref={title} tabIndex={-1} className="tp-empty__title" style={{ outline: "none", boxShadow: "none" }}>
          משהו השתבש
        </h1>
        <p>המסך הזה לא נפתח כמו שצריך. אם נרשמתם או שמרתם משהו ממש עכשיו, כדאי לבדוק שהוא נקלט.</p>
        <Button onClick={() => window.location.reload()}>טעינה מחדש</Button>
        <ButtonLink to="/" variant="ghost">
          לדף הבית
        </ButtonLink>
      </div>
    </main>
  );
}
