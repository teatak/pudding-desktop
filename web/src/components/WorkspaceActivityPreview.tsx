import { createContext, useCallback, useContext, useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

type PreviewSource = { sessionID: string };
type PreviewTarget = { sessionID: string; element: HTMLDivElement };

const WorkspaceActivityPreviewContext = createContext<{
  sessionID: string;
  source: PreviewSource | undefined;
  target: PreviewTarget | undefined;
  registerSource: (sessionID: string) => () => void;
  registerTarget: (sessionID: string, element: HTMLDivElement) => () => void;
} | undefined>(undefined);

export function WorkspaceActivityPreviewProvider({ sessionID, children }: {
  sessionID: string;
  children: ReactNode;
}) {
  const [source, setSource] = useState<PreviewSource>();
  const [target, setTarget] = useState<PreviewTarget>();
  const registerSource = useCallback((sourceSessionID: string) => {
    const registration = { sessionID: sourceSessionID };
    setSource(registration);
    return () => setSource((current) => current === registration ? undefined : current);
  }, []);
  const registerTarget = useCallback((targetSessionID: string, element: HTMLDivElement) => {
    const registration = { sessionID: targetSessionID, element };
    setTarget(registration);
    return () => setTarget((current) => current === registration ? undefined : current);
  }, []);
  const value = useMemo(() => ({ sessionID, source, target, registerSource, registerTarget }), [sessionID, source, target, registerSource, registerTarget]);
  return <WorkspaceActivityPreviewContext.Provider value={value}>{children}</WorkspaceActivityPreviewContext.Provider>;
}

export function useWorkspaceActivityPreview() {
  return useContext(WorkspaceActivityPreviewContext);
}

// Keep activity data and callbacks with their conversation. The toolbar owns the
// popup target without mirroring query data or hosting native previews.
export function WorkspaceActivityPreview({ sessionID, enabled, children }: {
  sessionID: string;
  enabled: boolean;
  children: ReactNode;
}) {
  const preview = useWorkspaceActivityPreview();
  const registerSource = preview?.registerSource;
  const eligible = enabled && preview?.sessionID === sessionID;
  useLayoutEffect(() => {
    if (eligible) return registerSource?.(sessionID);
  }, [eligible, registerSource, sessionID]);

  const target = preview?.target;
  return eligible && target?.sessionID === sessionID ? createPortal(children, target.element) : null;
}
