import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Modal, Toast } from "@douyinfe/semi-ui";
import { diagramApi } from "../api/diagrams";
import { useDiagramList } from "../components/EditorHeader/Modal/Open/hooks/useDiagramList";
import { useSettings } from "../hooks";
import useDiagramAdmin from "../hooks/useDiagramAdmin";
import logoLight from "../assets/logo_light_160.png";
import logoDark from "../assets/logo_dark_160.png";

export default function Diagrams() {
  const { t, i18n } = useTranslation();
  const { loading, error, local: diagrams, refresh } = useDiagramList();
  const { settings } = useSettings();
  const isAdmin = useDiagramAdmin();
  const [diagramToDelete, setDiagramToDelete] = useState(null);
  const [deleting, setDeleting] = useState(false);
  const title = t("diagrams");
  const dateFormat = new Intl.DateTimeFormat(i18n.resolvedLanguage, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  useEffect(() => {
    document.title = `${title} | drawDB`;
  }, [title]);

  async function deleteDiagram() {
    setDeleting(true);
    try {
      await diagramApi.delete(diagramToDelete.diagramId);
      setDiagramToDelete(null);
      refresh();
    } catch {
      Toast.error(t("oops_smth_went_wrong"));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[var(--semi-color-bg-1)] text-[var(--semi-color-text-0)]">
      <header className="border-b border-[var(--semi-color-border)] bg-[var(--semi-color-bg-0)]">
        <div className="mx-auto max-w-4xl px-6 py-4">
          <img
            src={settings.mode === "dark" ? logoDark : logoLight}
            alt="drawDB"
            className="h-8 w-auto"
          />
        </div>
      </header>

      <main className="mx-auto max-w-4xl px-6 py-12 sm:py-7">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          <Link
            to="/editor/new"
            className="inline-flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
          >
            <i className="bi bi-plus-lg" aria-hidden="true" />
            {t("create_new_diagram")}
          </Link>
        </div>

        <section
          aria-label={title}
          aria-busy={loading}
          className="overflow-hidden rounded-xl border border-[var(--semi-color-border)] bg-[var(--semi-color-bg-0)]"
        >
          {loading ? (
            <p role="status" className="px-5 py-7 text-[var(--semi-color-text-2)]">
              {t("loading")}
            </p>
          ) : error ? (
            <div className="px-5 py-7">
              <p role="alert">{error}</p>
              <button
                type="button"
                onClick={() => refresh()}
                className="mt-3 rounded px-2 py-1 text-sm font-semibold text-[var(--semi-color-primary)] hover:bg-[var(--semi-color-fill-0)]"
              >
                {t("history_retry")}
              </button>
            </div>
          ) : diagrams.length === 0 ? (
            <p className="px-5 py-7 text-[var(--semi-color-text-2)]">
              {t("no_saved_diagrams")}
            </p>
          ) : (
            <>
              <div
                aria-hidden="true"
                className={`grid grid-cols-[1fr_auto] gap-4 px-5 py-3 text-xs font-medium text-[var(--semi-color-text-2)] sm:hidden ${isAdmin ? "pe-16" : ""}`}
              >
                <span>{t("name")}</span>
                <span>{t("last_modified")}</span>
              </div>
              <ul className="divide-y divide-[var(--semi-color-border)] border-t border-[var(--semi-color-border)] sm:border-t-0">
                {diagrams.map((diagram) => (
                  <li key={diagram.diagramId} className="flex items-center">
                    <Link
                      to={`/diagrams/${encodeURIComponent(diagram.diagramId)}`}
                      className="grid min-w-0 flex-1 grid-cols-[auto_1fr_auto] items-center gap-x-4 gap-y-1 px-5 py-4 hover:bg-[var(--semi-color-fill-0)] focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-blue-600 sm:grid-cols-[auto_1fr]"
                    >
                      <span className="grid h-9 w-9 place-items-center rounded-lg bg-[var(--semi-color-primary-light-default)] text-[var(--semi-color-primary)] sm:row-span-2">
                        <i className="bi bi-diagram-3" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 break-words font-medium">
                        {diagram.name}
                      </span>
                      <time
                        dateTime={diagram.lastModified}
                        className="text-sm text-[var(--semi-color-text-2)] sm:col-start-2"
                      >
                        {dateFormat.format(new Date(diagram.lastModified))}
                      </time>
                    </Link>
                    {isAdmin && (
                      <button
                        type="button"
                        onClick={() => setDiagramToDelete(diagram)}
                        aria-label={t("delete_diagram_named", {
                          name: diagram.name,
                        })}
                        title={t("delete_diagram")}
                        className="me-3 grid h-8 w-8 flex-none place-items-center rounded-md text-[var(--semi-color-text-2)] hover:bg-[var(--semi-color-danger-light-default)] hover:text-[var(--semi-color-danger)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600"
                      >
                        <i className="bi bi-trash" aria-hidden="true" />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      </main>
      <Modal
        visible={Boolean(diagramToDelete)}
        title={t("delete_diagram")}
        onOk={deleteDiagram}
        onCancel={() => !deleting && setDiagramToDelete(null)}
        okText={t("delete")}
        cancelText={t("cancel")}
        confirmLoading={deleting}
        closable={!deleting}
        maskClosable={!deleting}
        style={{ maxWidth: "calc(100vw - 2rem)" }}
        okButtonProps={{ theme: "solid", type: "danger" }}
        cancelButtonProps={{ disabled: deleting }}
      >
        {t("delete_diagram_and_history", { name: diagramToDelete?.name })}
      </Modal>
    </div>
  );
}
