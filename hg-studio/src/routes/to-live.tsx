import { redirect } from "react-router";

/** Unknown paths, including /, land on the live page. */
export function loader() {
  throw redirect("/live");
}

export default function ToLive() {
  return null;
}
