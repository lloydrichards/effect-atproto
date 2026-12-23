import { Link } from "react-router";

export function Wordmark({ size = 29 }: { size?: number }) {
  return (
    <Link className="wordmark" to="/" aria-label="effect-atproto">
      <img src="/mark.svg" width={size} height={size} alt="" />
      <span>effect-atproto</span>
    </Link>
  );
}
