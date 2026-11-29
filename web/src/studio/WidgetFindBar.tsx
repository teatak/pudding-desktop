import { ContentFindBar } from "@/components/ContentFindBar";
import { useEffect, useRef, useState } from "react";
import { widgetPage } from "./pageControls";

export function WidgetFindBar({ identity, sessionID, onClose }: {
  identity: string;
  sessionID: string;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState(0);
  const [activeMatch, setActiveMatch] = useState(0);
  const requestID = useRef(0);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", escape);
    const page = widgetPage(identity, sessionID);
    if (!page) return () => window.removeEventListener("keydown", escape);
    const found = (event: Event) => {
      const result = (event as Event & { result: { requestId: number; matches: number; activeMatchOrdinal: number } }).result;
      if (result.requestId !== requestID.current) return;
      setMatches(result.matches);
      setActiveMatch(result.activeMatchOrdinal);
    };
    page.addEventListener("found-in-page", found);
    return () => {
      window.removeEventListener("keydown", escape);
      page.removeEventListener("found-in-page", found);
      if (page.isConnected && page.dataset.widgetReady === "true")
        page.stopFindInPage("clearSelection");
    };
  }, [identity, sessionID]);

  useEffect(() => {
    const page = widgetPage(identity, sessionID);
    setMatches(0);
    setActiveMatch(0);
    if (!page) return;
    if (!query) {
      page.stopFindInPage("clearSelection");
      return;
    }
    const timer = window.setTimeout(() => {
      if (page.isConnected && page.dataset.widgetReady === "true")
        requestID.current = page.findInPage(query);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [identity, query, sessionID]);

  const next = (forward: boolean) => {
    const page = widgetPage(identity, sessionID);
    if (page && query) requestID.current = page.findInPage(query, { findNext: true, forward });
  };

  return <ContentFindBar query={query} matches={matches} activeMatch={activeMatch} onQuery={setQuery} onNext={next} onClose={onClose} />;
}
