import { useEffect, useState } from "react";

export interface Route {
  path: string[];
  query: URLSearchParams;
}

/** Old URLs (README, video script, judges' bookmarks) keep working. */
function redirect(path: string[], query: URLSearchParams): string | null {
  const [p] = path;
  if (p === "process") return query.get("r") ? `jobs/${query.get("r")}` : "queue";
  if (p === "onboard") return "layouts/new";
  if (p === "rules") return "layouts";
  if (p === "about") return "how-it-works";
  return null;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, "");
  const [p = "", q = ""] = raw.split("?");
  const route = { path: p.split("/").filter(Boolean).map(decodeURIComponent), query: new URLSearchParams(q) };
  const to = redirect(route.path, route.query);
  if (to !== null) {
    window.history.replaceState(null, "", "#/" + to);
    return parse();
  }
  return route;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return route;
}

export function go(path: string) {
  window.location.hash = "#/" + path.replace(/^\//, "");
}

export function href(path: string) {
  return "#/" + path.replace(/^\//, "");
}
