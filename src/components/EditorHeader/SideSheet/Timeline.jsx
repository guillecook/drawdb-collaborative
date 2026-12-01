import { useCallback, useEffect, useRef, useState } from "react";
import { Button, Modal, Spin } from "@douyinfe/semi-ui";
import { useTranslation } from "react-i18next";
import { useCollab } from "../../../hooks";
import "./Timeline.css";
import { diagramApi } from "../../../api/diagrams";

function changeTitle(change, t) {
  const action = t(`history_action_${change.kind}`, {
    defaultValue: change.kind,
  });
  const entity = t(`history_entity_${change.entityType}`, {
    defaultValue: change.entityType || "",
  });
  return `${action} ${entity} ${change.label || ""}${change.property ? ` · ${t(`history_property_${change.property}`, { defaultValue: change.property })}` : ""}`.trim();
}

function readableValue(value, t) {
  if (value === null || value === undefined) return "—";
  if (typeof value === "boolean")
    return t(value ? "history_yes" : "history_no");
  if (Array.isArray(value))
    return value.map((item) => readableValue(item, t)).join("\n");
  if (typeof value !== "object") return String(value);
  return Object.entries(value)
    .filter(
      ([key, item]) =>
        !["id", "locked", "collapsed", "color"].includes(key) &&
        item !== "" &&
        item !== null &&
        item !== undefined &&
        (!Array.isArray(item) || item.length),
    )
    .map(
      ([key, item]) =>
        `${t(`history_property_${key}`, { defaultValue: key })} · ${readableValue(item, t)}`,
    )
    .join("\n");
}

function ChangeValue({ value, label, t }) {
  if (value === undefined || value === null) return null;
  return (
    <div className="min-w-0">
      <div className="mb-1 text-xs font-medium history-muted">{label}</div>
      <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words rounded border history-border history-surface p-2 text-xs">
        {readableValue(value, t)}
      </pre>
    </div>
  );
}

function ChangeDetails({ change, t, skipped = false, onReapply, busy }) {
  const outside = skipped && change.status !== "applied";
  return (
    <details className="rounded border history-border">
      <summary className="cursor-pointer px-3 py-2 text-sm marker:text-zinc-400">
        <span className={outside ? "line-through history-muted" : ""}>
          {changeTitle(change, t)}
        </span>
        {outside && (
          <span className="mt-1 block text-xs history-outside">
            {t("history_outside")}
          </span>
        )}
        {skipped && change.status === "applied" && (
          <span className="mt-1 block text-xs history-recovered">
            {t("history_recovered")}
          </span>
        )}
      </summary>
      <div className="space-y-3 border-t history-border px-3 py-3">
        <ChangeValue
          label={t("history_before")}
          value={change.beforeDisplay ?? change.before}
          t={t}
        />
        <ChangeValue
          label={t("history_after")}
          value={change.afterDisplay ?? change.after}
          t={t}
        />
        {(change.companions || []).map((related) => (
          <ChangeDetails key={related.id} change={related} t={t} />
        ))}
        {change.reapplicable && onReapply && (
          <Button
            size="small"
            disabled={busy || change.status === "applied"}
            onClick={() => onReapply(change)}
          >
            {change.status === "applied"
              ? t("history_already_applied")
              : t("history_reapply")}
          </Button>
        )}
      </div>
    </details>
  );
}

function Revision({
  revision,
  t,
  currentVersion,
  onAction,
  busy,
  diagramId,
  skipped = false,
}) {
  const [skippedRevisions, setSkippedRevisions] = useState([]);
  const [revisionOpen, setRevisionOpen] = useState(false);
  const [refreshedChanges, setRefreshedChanges] = useState(null);
  useEffect(() => {
    if (!revisionOpen) return;
    let canceled = false;
    diagramApi
      .history(diagramId, { before: revision.version + 1, limit: 1 })
      .then((result) => {
        if (!canceled && result.revisions[0]?.version === revision.version)
          setRefreshedChanges(result.revisions[0].changes);
      })
      .catch(() => {});
    return () => {
      canceled = true;
    };
  }, [revisionOpen, diagramId, revision.version, currentVersion]);
  const [loadingSkipped, setLoadingSkipped] = useState(false);
  const [skippedError, setSkippedError] = useState("");
  const [nextSkippedBefore, setNextSkippedBefore] = useState(null);
  const [skippedOpen, setSkippedOpen] = useState(false);
  const requestRef = useRef(0);
  const hasSkippedVersions =
    revision.kind === "restore" &&
    revision.previousVersion > revision.sourceVersion;
  const title =
    revision.kind === "initial"
      ? t("history_initial")
      : revision.kind === "restore"
        ? t("history_restored_version", { version: revision.sourceVersion })
        : revision.kind === "reapply"
          ? t("history_reapplied_change", { version: revision.sourceVersion })
          : revision.changes?.length === 1
            ? changeTitle(revision.changes[0], t)
            : t("history_change_count", {
                count: revision.changes?.length || 0,
              });
  const date = new Date(revision.createdAt);
  const loadSkipped = useCallback(
    async (before) => {
      const request = ++requestRef.current;
      setLoadingSkipped(true);
      setSkippedError("");
      try {
        const result = await diagramApi.history(diagramId, {
          before: before ?? revision.previousVersion + 1,
          limit: 30,
        });
        if (request !== requestRef.current) return;
        const entries = result.revisions.filter(
          (item) => item.version > revision.sourceVersion,
        );
        setSkippedRevisions((previous) =>
          before ? [...previous, ...entries] : entries,
        );
        setNextSkippedBefore(
          result.nextBefore > revision.sourceVersion ? result.nextBefore : null,
        );
      } catch (error) {
        if (request === requestRef.current) setSkippedError(error.message);
      } finally {
        if (request === requestRef.current) setLoadingSkipped(false);
      }
    },
    [diagramId, revision.previousVersion, revision.sourceVersion],
  );
  useEffect(() => {
    if (skippedOpen) loadSkipped();
    return () => {
      requestRef.current += 1;
    };
  }, [skippedOpen, currentVersion, loadSkipped]);
  return (
    <article
      className={
        skipped
          ? "border-l-2 history-border pl-3"
          : "border-b history-border px-5 py-4"
      }
    >
      <details
        onToggle={(event) => {
          if (event.target === event.currentTarget)
            setRevisionOpen(event.currentTarget.open);
        }}
      >
        <summary className="cursor-pointer text-sm marker:text-zinc-400">
          <span className="font-medium">{title}</span>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 pl-3 text-xs history-muted">
            <span>v{revision.version}</span>
            {revision.version === currentVersion && (
              <span className="font-medium history-recovered">
                {t("history_current")}
              </span>
            )}
            <span className="break-all">
              {revision.actorEmail || t("history_unknown_author")}
            </span>
            <time
              dateTime={revision.createdAt}
              title={Number.isNaN(date.getTime()) ? "" : date.toLocaleString()}
            >
              {Number.isNaN(date.getTime()) ? "" : date.toLocaleString()}
            </time>
          </div>
        </summary>
        <div className="mt-3 space-y-2">
          {(refreshedChanges || revision.changes || []).map((change) => (
            <ChangeDetails
              key={change.id}
              change={change}
              t={t}
              skipped={skipped}
              busy={busy}
              onReapply={(selected) =>
                onAction({
                  action: "reapply",
                  sourceVersion: revision.version,
                  changeId: selected.id,
                })
              }
            />
          ))}
          {revision.version !== currentVersion && (
            <Button
              className="mt-2"
              size="small"
              disabled={busy}
              onClick={() =>
                onAction({ action: "restore", sourceVersion: revision.version })
              }
            >
              {t("history_restore_version", { version: revision.version })}
            </Button>
          )}
        </div>
      </details>
      {hasSkippedVersions && (
        <details
          className="mt-3"
          onToggle={(event) => {
            if (event.target === event.currentTarget)
              setSkippedOpen(event.currentTarget.open);
          }}
        >
          <summary className="cursor-pointer text-xs history-muted">
            {t("history_skipped_versions_label")}
          </summary>
          <div className="mt-3 space-y-4">
            {loadingSkipped && <Spin size="small" />}
            {skippedError && (
              <p role="alert" className="text-xs history-error">
                {skippedError}
              </p>
            )}
            {skippedRevisions.map((item) => (
              <Revision
                key={item.version}
                revision={item}
                t={t}
                currentVersion={currentVersion}
                onAction={onAction}
                busy={busy}
                diagramId={diagramId}
                skipped
              />
            ))}
            {skippedError && (
              <Button
                size="small"
                disabled={loadingSkipped}
                onClick={() => loadSkipped()}
              >
                {t("history_retry")}
              </Button>
            )}
            {!loadingSkipped && nextSkippedBefore && (
              <Button
                size="small"
                onClick={() => loadSkipped(nextSkippedBefore)}
              >
                {t("history_load_more")}
              </Button>
            )}
          </div>
        </details>
      )}
    </article>
  );
}

export default function Timeline() {
  const { t } = useTranslation();
  const {
    sessionDiagramId,
    historyVersion,
    prepareHistoryAction,
    acceptHistoryResult,
  } = useCollab();
  const [revisions, setRevisions] = useState([]);
  const [nextBefore, setNextBefore] = useState(null);
  const [currentVersion, setCurrentVersion] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [actionError, setActionError] = useState("");
  const requestRef = useRef(0);
  const diagramRef = useRef(sessionDiagramId);
  diagramRef.current = sessionDiagramId;

  const loadHistory = useCallback(
    async (before) => {
      if (!sessionDiagramId) return;
      const request = ++requestRef.current;
      setLoading(true);
      setError("");
      try {
        const result = await diagramApi.history(sessionDiagramId, { before });
        if (request !== requestRef.current) return;
        setRevisions((previous) => {
          const fresh = new Map(
            result.revisions.map((item) => [item.version, item]),
          );
          return [
            ...result.revisions,
            ...previous.filter((item) => !fresh.has(item.version)),
          ].sort((a, b) => b.version - a.version);
        });
        setNextBefore((previous) =>
          before || !previous
            ? result.nextBefore
            : Math.min(previous, result.nextBefore ?? previous),
        );
        setCurrentVersion(result.currentVersion);
      } catch (failure) {
        if (request === requestRef.current) setError(failure.message);
      } finally {
        if (request === requestRef.current) setLoading(false);
      }
    },
    [sessionDiagramId],
  );

  useEffect(() => {
    setRevisions([]);
    setNextBefore(null);
    setCurrentVersion(null);
    setPreview(null);
    setActionError("");
  }, [sessionDiagramId]);

  useEffect(() => {
    loadHistory();
    return () => {
      requestRef.current += 1;
    };
  }, [loadHistory, historyVersion]);

  const openPreview = async (action) => {
    const diagramId = sessionDiagramId;
    setBusy(true);
    setActionError("");
    setPreview(null);
    try {
      if (prepareHistoryAction && !(await prepareHistoryAction())) return;
      const result = await diagramApi.previewHistory(diagramId, action);
      if (diagramRef.current !== diagramId) return;
      setPreview({ ...action, ...result });
    } catch (failure) {
      if (diagramRef.current === diagramId) setActionError(failure.message);
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    const diagramId = sessionDiagramId;
    setBusy(true);
    setActionError("");
    try {
      if (prepareHistoryAction && !(await prepareHistoryAction())) return;
      const result = await diagramApi.confirmHistory(diagramId, {
        action: preview.action,
        sourceVersion: preview.sourceVersion,
        changeId: preview.changeId,
        baseVersion: preview.baseVersion,
        operationId: preview.operationId,
      });
      if (diagramRef.current !== diagramId) return;
      acceptHistoryResult?.(result.diagram);
      setPreview(null);
      await loadHistory();
    } catch (failure) {
      if (diagramRef.current !== diagramId) return;
      setActionError(
        failure.status === 409 ? t("history_stale_preview") : failure.message,
      );
      if (failure.status === 409) {
        setPreview((previous) =>
          previous ? { ...previous, status: "stale" } : previous,
        );
        await loadHistory();
      }
    } finally {
      setBusy(false);
    }
  };

  const stalePreview =
    preview &&
    (preview.status === "stale" || currentVersion > preview.baseVersion);

  if (!sessionDiagramId)
    return (
      <p className="m-5 text-sm history-muted">{t("history_save_first")}</p>
    );

  return (
    <div className="drawdb-history">
      {error && (
        <div role="alert" className="m-5 space-y-2 text-sm history-error">
          <p>{error}</p>
          <Button size="small" onClick={() => loadHistory()}>
            {t("history_retry")}
          </Button>
        </div>
      )}
      {actionError && (
        <p role="alert" className="mx-5 my-3 text-sm history-error">
          {actionError}
        </p>
      )}
      {revisions.map((revision) => (
        <Revision
          key={`${sessionDiagramId}-${revision.version}`}
          revision={revision}
          t={t}
          currentVersion={currentVersion}
          onAction={openPreview}
          busy={busy}
          diagramId={sessionDiagramId}
        />
      ))}
      {loading && (
        <div
          className="flex justify-center p-5"
          role="status"
          aria-label={t("history_loading")}
        >
          <Spin />
        </div>
      )}
      {!loading && !error && revisions.length === 0 && (
        <p className="m-5 text-sm text-zinc-500">{t("no_activity")}</p>
      )}
      {!loading && nextBefore && (
        <div className="p-4 text-center">
          <Button size="small" onClick={() => loadHistory(nextBefore)}>
            {t("history_load_more")}
          </Button>
        </div>
      )}
      <Modal
        visible={Boolean(preview)}
        className="drawdb-history"
        style={{ maxWidth: "calc(100vw - 24px)" }}
        title={
          preview?.action === "restore"
            ? t("history_restore_version", { version: preview.sourceVersion })
            : t("history_reapply")
        }
        onCancel={() => !busy && setPreview(null)}
        onOk={confirm}
        okText={t("history_confirm")}
        cancelText={t("cancel")}
        confirmLoading={busy}
        okButtonProps={{
          disabled: preview?.status !== "ready" || busy || stalePreview,
        }}
        width={540}
      >
        <p className="mb-4 text-sm">
          {stalePreview
            ? t("history_stale_preview")
            : preview?.status === "ready"
              ? t("history_preview_notice", { version: preview.baseVersion })
              : preview?.message ||
                t(
                  preview?.status === "already_applied"
                    ? "history_already_applied"
                    : "history_conflict",
                )}
        </p>
        {stalePreview && (
          <Button
            className="mb-4"
            disabled={busy}
            onClick={() =>
              openPreview({
                action: preview.action,
                sourceVersion: preview.sourceVersion,
                changeId: preview.changeId,
              })
            }
          >
            {t("history_refresh_preview")}
          </Button>
        )}
        {actionError && !stalePreview && (
          <p role="alert" className="mb-4 text-sm history-error">
            {actionError}
          </p>
        )}
        <div className="max-h-[55vh] space-y-2 overflow-auto">
          {(preview?.changes || []).map((change) => (
            <ChangeDetails key={change.id} change={change} t={t} />
          ))}
        </div>
      </Modal>
    </div>
  );
}
