import { useEffect, useState } from "react";
import { diagramApi } from "../api/diagrams";

export default function useDiagramAdmin() {
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    let cancelled = false;
    diagramApi.me().then(
      (session) => {
        if (!cancelled) setIsAdmin(session?.isAdmin === true);
      },
      () => {
        if (!cancelled) setIsAdmin(false);
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  return isAdmin;
}
