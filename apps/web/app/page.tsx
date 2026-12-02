"use client";

import { useEffect, useState } from "react";

// incident summaries keep navigation and the selected room on one server contract
type Incident = {
  id: string;
  title?: string;
  service: string;
  severity: string;
  status: string;
  openedAt?: string;
  createdAt?: string;
  updatedAt: string;
  summary: string;
  owner?: string;
  environment?: string;
  isSynthetic?: boolean;
};

// evidence entries link every timeline observation back to its source
type Evidence = {
  id: string;
  type?: string;
  kind?: string;
  title?: string;
  source?: string;
  occurredAt: string;
  summary?: string;
  content?: string;
};

// proposals expose only reviewable actions returned by the incident service
type Proposal = {
  id: string;
  title?: string;
  description?: string;
  actionType?: string;
  arguments?: Record<string, unknown>;
  evidenceIds?: string[];
  rationale?: string;
  risk?: string;
  impact?: string;
  status: string;
  createdAt?: string;
};

// runbook content keeps operational guidance beside the incident evidence
type Runbook = {
  title?: string;
  service?: string;
  summary?: string;
  content?: string;
  steps?: string[];
  version?: number;
  url?: string;
};

// audit entries make every human decision visible in the room
type AuditEntry = {
  id: string;
  action?: string;
  eventType?: string;
  actor: string;
  occurredAt?: string;
  createdAt?: string;
  detail?: string;
  metadata?: unknown;
};

// incident detail responses supply the evidence and review state shown in the room
type IncidentDetails = {
  incident: Incident;
  evidence: Evidence[];
  runbook: Runbook | null;
  proposals: Proposal[];
  audit: AuditEntry[];
};

// citations retain the evidence identifiers returned by the investigation service
type Citation = string | { evidenceId: string; label?: string };

// tool activity stays visible so investigation provenance is never implied
type ToolCall = {
  name: string;
  status?: string;
  summary?: string;
};

// investigation results carry only server-produced findings and optional provenance
type InvestigationResult = {
  answer: string;
  citations?: Citation[];
  toolCalls?: ToolCall[];
  proposal?: Proposal;
};

// action labels make safe proposal types legible without exposing internal identifiers
function humanizeActionType(value: string): string {
  return value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^./, (letter) => letter.toUpperCase());
}

// decision responses replace stale proposal copies returned by investigations
function mergeProposal(proposals: Proposal[], updated: Proposal): Proposal[] {
  return [...proposals.filter((proposal) => proposal.id !== updated.id), updated];
}

// network errors remain visible rather than being replaced with demo responses
async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(url, {
    cache: "no-store",
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...((init.headers ?? {}) as Record<string, string>),
    },
  });
  const rawBody = await response.text();
  let body: unknown = null;

  if (rawBody) {
    try {
      body = JSON.parse(rawBody);
    } catch {
      if (response.ok) {
        throw new Error("The server returned an unreadable response.");
      }
    }
  }

  if (!response.ok) {
    let message = `Request failed (${response.status}).`;
    if (body && typeof body === "object") {
      if ("error" in body && typeof body.error === "string") message = body.error;
      else if ("message" in body && typeof body.message === "string") message = body.message;
    }
    throw Object.assign(new Error(message), { status: response.status });
  }

  if (!body || typeof body !== "object") {
    throw new Error("The server returned an empty or invalid response.");
  }

  return body as T;
}

// inline citations keep findings connected to their visible evidence sources
function renderCitedText(text: string) {
  return text.split(/(\[\[evidence:[A-Za-z0-9._:-]+\]\])/g).map((part, index) => {
    const citation = /^\[\[evidence:([A-Za-z0-9._:-]+)\]\]$/.exec(part);
    return citation ? <a href={`#evidence-${encodeURIComponent(citation[1])}`} key={`${citation[1]}-${index}`}>[{citation[1]}]</a> : part;
  });
}

// timestamps use a consistent readable format while preserving unknown values
function formatDate(value?: string) {
  if (!value) return "Time not provided";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(date);
}

// the page coordinates incident loading, investigation and human review
export default function HomePage() {
  const [incidents, setIncidents] = useState<Incident[]>([]);
  const [selectedId, setSelectedId] = useState("");
  const [listLoading, setListLoading] = useState(true);
  const [listError, setListError] = useState("");
  const [authRequired, setAuthRequired] = useState(false);
  const [password, setPassword] = useState("");
  const [loginBusy, setLoginBusy] = useState(false);
  const [loginError, setLoginError] = useState("");
  const [logoutBusy, setLogoutBusy] = useState(false);
  const [logoutError, setLogoutError] = useState("");
  const [listReload, setListReload] = useState(0);
  const [detail, setDetail] = useState<IncidentDetails | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [detailReload, setDetailReload] = useState(0);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<InvestigationResult | null>(null);
  const [investigating, setInvestigating] = useState(false);
  const [investigationError, setInvestigationError] = useState("");
  const [busyProposalId, setBusyProposalId] = useState("");
  const [decisionError, setDecisionError] = useState("");
  const [decisionNotice, setDecisionNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    setListLoading(true);
    setListError("");

    requestJson<{ incidents: Incident[] }>("/api/incidents", { signal: controller.signal })
      .then((result) => {
        if (!Array.isArray(result.incidents)) {
          throw new Error("The incident list response is missing its incidents array.");
        }
        const validIncidents = result.incidents.filter(
          (incident) => incident && typeof incident.id === "string",
        );
        setAuthRequired(false);
        setIncidents(validIncidents);
        setSelectedId((current) =>
          validIncidents.some((incident) => incident.id === current)
            ? current
            : validIncidents[0]?.id ?? "",
        );
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          const unauthorized = error instanceof Error && "status" in error && error.status === 401;
          setAuthRequired(unauthorized);
          setListError(error instanceof Error ? error.message : "Unable to load incidents.");
          if (unauthorized) {
            setIncidents([]);
            setSelectedId("");
            setDetail(null);
          }
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setListLoading(false);
      });

    return () => controller.abort();
  }, [listReload]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      setDetailLoading(false);
      setDetailError("");
      return;
    }

    const controller = new AbortController();
    setDetail(null);
    setDetailLoading(true);
    setDetailError("");
    setAnswer(null);
    setDecisionError("");
    setDecisionNotice("");

    requestJson<IncidentDetails>(`/api/incidents/${encodeURIComponent(selectedId)}`, {
      signal: controller.signal,
    })
      .then((result) => {
        if (
          !result.incident ||
          !Array.isArray(result.evidence) ||
          !Array.isArray(result.proposals) ||
          !Array.isArray(result.audit)
        ) {
          throw new Error("The incident detail response is incomplete.");
        }
        setDetail(result);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) {
          if (error instanceof Error && "status" in error && error.status === 401) {
            setAuthRequired(true);
            setIncidents([]);
            setSelectedId("");
            setDetail(null);
          } else {
            setDetailError(error instanceof Error ? error.message : "Unable to load this incident.");
          }
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setDetailLoading(false);
      });

    return () => controller.abort();
  }, [selectedId, detailReload]);

  const selectedIncident = incidents.find((incident) => incident.id === selectedId);
  const activeCount = incidents.filter(
    (incident) => !["resolved", "closed"].includes(incident.status.toLowerCase()),
  ).length;

  return (
    <div className="app-shell">
      <header className="topbar">
        <a className="brand" href="#workspace" aria-label="Oncall home">
          <span className="brand-mark" aria-hidden="true"><span /></span>
          <span className="brand-name">oncall<span className="brand-period">.</span></span>
        </a>
        <div className="topbar-context">
          <span className="topbar-divider" aria-hidden="true" />
          <span>Incident workspace</span>
        </div>
        <div className="topbar-right">
          <span className="topbar-label">Operator workspace</span>
          {!authRequired && !listLoading && !listError ? (
            <button
              className="button button-reject logout-button"
              type="button"
              disabled={logoutBusy}
              onClick={async () => {
                setLogoutBusy(true);
                setLogoutError("");
                try {
                  await requestJson<{ ok: boolean }>("/api/session", { method: "DELETE" });
                  setIncidents([]);
                  setSelectedId("");
                  setDetail(null);
                  setAnswer(null);
                  setAuthRequired(true);
                  setListError("");
                } catch (error) {
                  setLogoutError(error instanceof Error ? error.message : "Unable to sign out.");
                } finally {
                  setLogoutBusy(false);
                }
              }}
            >{logoutBusy ? "Signing out…" : "Sign out"}</button>
          ) : null}
          {logoutError ? <span className="logout-error" role="alert">{logoutError}</span> : null}
          <span className="avatar" aria-label="On-call engineer">OC</span>
        </div>
      </header>

      <div className="workspace" id="workspace">
        <aside className="sidebar" aria-label="Incident navigation">
          <div className="sidebar-heading">
            <div>
              <p className="eyebrow">Operations</p>
              <h2>Incidents</h2>
            </div>
            <span className="count-badge">{activeCount}</span>
          </div>
          <div className="sidebar-section-label">
            <span>ACTIVE</span>
            <span className="live-dot" aria-hidden="true" />
          </div>

          {listLoading && incidents.length === 0 ? (
            <div className="sidebar-message" role="status">Loading incidents…</div>
          ) : null}
          {listError && !authRequired ? (
            <div className="sidebar-error" role="alert">
              <strong>Could not reach incidents</strong>
              <span>{listError}</span>
              <button className="text-button" onClick={() => setListReload((value) => value + 1)}>
                Try again
              </button>
            </div>
          ) : null}
          {!listLoading && !listError && incidents.length === 0 ? (
            <div className="sidebar-message">No incidents returned by the server.</div>
          ) : null}

          <div className="incident-list">
            {incidents.map((incident) => (
              <button
                className={`incident-nav-item ${selectedId === incident.id ? "is-selected" : ""}`}
                key={incident.id}
                onClick={() => setSelectedId(incident.id)}
                disabled={investigating || Boolean(busyProposalId)}
                aria-current={selectedId === incident.id ? "page" : undefined}
              >
                <span className={`severity-mark severity-${incident.severity.toLowerCase()}`} />
                <span className="incident-nav-copy">
                  <span className="incident-nav-title">{incident.title}</span>
                  <span className="incident-nav-meta">{incident.service} <span>·</span> {incident.status}</span>
                </span>
                <span className="nav-chevron" aria-hidden="true">›</span>
              </button>
            ))}
          </div>

          <div className="sidebar-footer">
            <div className="footer-icon" aria-hidden="true">↗</div>
            <div><strong>Evidence first</strong><span>Review sources before acting</span></div>
          </div>
        </aside>

        <main className="main-column" aria-label="Selected incident">
          {!selectedId && listLoading ? (
            <section className="empty-state" role="status">
              <span className="empty-icon">◌</span><h1>Loading your incident room</h1>
              <p>Connecting to the incident service…</p>
            </section>
          ) : null}
          {!selectedId && (listError || authRequired) ? (
            <section className={`empty-state ${authRequired ? "auth-empty-state" : ""}`}>
              {authRequired ? (
                <>
                  <span className="empty-icon">⌑</span><h1>Sign in to your workspace</h1>
                  <p>Your operator session is required to view incidents and record review decisions.</p>
                  <form
                    className="login-form"
                    onSubmit={async (event) => {
                      event.preventDefault();
                      if (!password || loginBusy) return;
                      setLoginBusy(true);
                      setLoginError("");
                      try {
                        await requestJson<unknown>("/api/session", {
                          method: "POST",
                          body: JSON.stringify({ password }),
                        });
                        setPassword("");
                        setAuthRequired(false);
                        setListReload((value) => value + 1);
                      } catch (error) {
                        setLoginError(error instanceof Error ? error.message : "Unable to sign in.");
                      } finally {
                        setLoginBusy(false);
                      }
                    }}
                  >
                    <label htmlFor="operator-password">Operator password</label>
                    <input id="operator-password" type="password" autoComplete="current-password" autoFocus value={password} onChange={(event) => setPassword(event.target.value)} />
                    {loginError ? <span className="inline-error" role="alert">{loginError}</span> : null}
                    <button className="button button-primary" type="submit" disabled={!password || loginBusy}>{loginBusy ? "Signing in…" : "Continue"}</button>
                  </form>
                </>
              ) : <>
              <span className="empty-icon empty-icon-alert">!</span><h1>Incident service unavailable</h1>
              <p>The workspace only shows incidents returned by the server. Check the connection and try again.</p>
              <button className="button button-primary" onClick={() => setListReload((value) => value + 1)}>Retry connection</button>
              </>}
            </section>
          ) : null}
          {!selectedId && !listLoading && !listError ? (
            <section className="empty-state">
              <span className="empty-icon">◌</span><h1>No active incident selected</h1>
              <p>When the server returns an incident, its evidence and review history will appear here.</p>
            </section>
          ) : null}
          {selectedId && detailLoading ? (
            <section className="empty-state" role="status">
              <span className="empty-icon">◌</span><h1>Opening incident room</h1>
              <p>Loading evidence and review history…</p>
            </section>
          ) : null}
          {selectedId && detailError ? (
            <section className="empty-state">
              <span className="empty-icon empty-icon-alert">!</span><h1>Could not load this incident</h1>
              <p>{detailError}</p>
              <button className="button button-primary" onClick={() => setDetailReload((value) => value + 1)}>Retry incident</button>
            </section>
          ) : null}

          {detail && !detailLoading ? (
            <>
              <div className="breadcrumb"><span>Operations</span><span aria-hidden="true">/</span><strong>Incident room</strong></div>
              <section className="incident-header">
                <div className="incident-title-row">
                  <div>
                    <div className="title-kicker"><span className={`severity-pill severity-pill-${detail.incident.severity.toLowerCase()}`}>{detail.incident.severity}</span><span className="service-label">{detail.incident.service}</span></div>
                    <h1>{detail.incident.title || `${detail.incident.service} incident`}</h1>
                  </div>
                  <span className={`status-pill status-${detail.incident.status.toLowerCase()}`}>{detail.incident.status}</span>
                </div>
                <p className="incident-summary">{detail.incident.summary}</p>
                <div className="incident-facts">
                  <div><span>Opened</span><strong>{formatDate(detail.incident.openedAt || detail.incident.createdAt)}</strong></div>
                  <div><span>Last updated</span><strong>{formatDate(detail.incident.updatedAt)}</strong></div>
                  <div><span>On-call</span><strong>{detail.incident.owner || "Unassigned"}</strong></div>
                  {detail.incident.environment ? <div><span>Environment</span><strong>{detail.incident.environment}</strong></div> : null}
                  {detail.incident.isSynthetic ? <div><span>Data</span><strong>Synthetic</strong></div> : null}
                </div>
              </section>

              <section className="panel investigation-panel" aria-labelledby="investigation-title">
                <div className="section-heading">
                  <div className="heading-icon heading-icon-evergreen" aria-hidden="true">↗</div>
                  <div><p className="eyebrow">Investigation</p><h2 id="investigation-title">Ask about this incident</h2></div>
                  <span className="server-note"><span /> Server-backed</span>
                </div>
                <p className="panel-intro">Ask a focused question. Findings and tool activity appear only when the incident service returns them.</p>
                {answer ? (
                  <div className="answer-card" aria-live="polite">
                    <div className="answer-heading"><span className="answer-mark">↳</span><strong>Investigation response</strong><span>{answer.toolCalls?.length ?? 0} tool calls</span></div>
                    <p className="answer-text">{renderCitedText(answer.answer)}</p>
                    {answer.citations?.length ? (
                      <div className="citation-list" aria-label="Evidence citations">
                        <span className="sub-label">CITED EVIDENCE</span>
                        {answer.citations.map((citation, index) => {
                          const evidenceId = typeof citation === "string" ? citation : citation.evidenceId;
                          const label = typeof citation === "string" ? citation : citation.label || citation.evidenceId;
                          return <a href={`#evidence-${encodeURIComponent(evidenceId)}`} key={`${evidenceId}-${index}`}>{label} <span aria-hidden="true">↗</span></a>;
                        })}
                      </div>
                    ) : <p className="quiet-note">No evidence citations were returned.</p>}
                    {answer.toolCalls?.length ? (
                      <details className="tool-call-details">
                        <summary>View tool activity</summary>
                        <ul>{answer.toolCalls.map((call, index) => <li key={`${call.name}-${index}`}><strong>{call.name}</strong><span>{call.status || "completed"}</span>{call.summary ? <p>{call.summary}</p> : null}</li>)}</ul>
                      </details>
                    ) : null}
                  </div>
                ) : null}
                {investigationError ? <p className="inline-error" role="alert">{investigationError}</p> : null}
                <form
                  className="question-form"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const cleanQuestion = question.trim();
                    if (!cleanQuestion || !selectedId || investigating) return;
                    setInvestigating(true);
                    setInvestigationError("");
                    try {
                      const result = await requestJson<InvestigationResult>(
                        `/api/incidents/${encodeURIComponent(selectedId)}/investigate`,
                        { method: "POST", body: JSON.stringify({ question: cleanQuestion }) },
                      );
                      if (typeof result.answer !== "string") {
                        throw new Error("The investigation response did not include an answer.");
                      }
                      setAnswer(result);
                      setQuestion("");
                      try {
                        const updated = await requestJson<IncidentDetails>(`/api/incidents/${encodeURIComponent(selectedId)}`);
                        setDetail((current) => current?.incident.id === selectedId ? updated : current);
                      } catch {
                        setInvestigationError("The investigation completed, but the incident could not be refreshed. Retry the incident view to see any proposed action.");
                      }
                    } catch (error) {
                      if (error instanceof Error && "status" in error && error.status === 401) {
                        setAuthRequired(true);
                        setIncidents([]);
                        setSelectedId("");
                        setDetail(null);
                      } else {
                        setInvestigationError(error instanceof Error ? error.message : "Investigation failed.");
                      }
                    } finally {
                      setInvestigating(false);
                    }
                  }}
                >
                  <label className="sr-only" htmlFor="incident-question">Ask a question about this incident</label>
                  <textarea
                    id="incident-question"
                    value={question}
                    onChange={(event) => setQuestion(event.target.value)}
                    placeholder="What changed before the errors started?"
                    rows={2}
                    disabled={investigating || Boolean(busyProposalId)}
                  />
                  <div className="form-footer"><span>Ground findings in the evidence listed below</span><button className="button button-primary" type="submit" disabled={!question.trim() || investigating || Boolean(busyProposalId)}>{investigating ? <><span className="button-spinner" /> Investigating…</> : <>Investigate <span aria-hidden="true">↗</span></>}</button></div>
                </form>
              </section>

              <section className="panel evidence-panel" aria-labelledby="evidence-title">
                <div className="section-heading section-heading-spread">
                  <div className="heading-group"><div className="heading-icon heading-icon-ink" aria-hidden="true">≋</div><div><p className="eyebrow">Incident timeline</p><h2 id="evidence-title">Evidence</h2></div></div>
                  <span className="item-count">{detail.evidence.length} items</span>
                </div>
                {detail.evidence.length ? (
                  <ol className="timeline-list">
                    {detail.evidence.map((item) => (
                      <li className="timeline-item" id={`evidence-${item.id}`} key={item.id}>
                        <span className="timeline-marker" aria-hidden="true" />
                        <div className="timeline-content">
                          <div className="timeline-meta"><span className="evidence-type">{item.type || item.kind || "evidence"}</span><time>{formatDate(item.occurredAt)}</time></div>
                          <h3>{item.title || item.kind || item.type || "Evidence event"}</h3>
                          <p>{item.summary || item.content || "No description was provided."}</p>
                          <span className="source-label">Source <strong>{item.source || "Source not provided"}</strong><span className="evidence-id">{item.id}</span></span>
                        </div>
                      </li>
                    ))}
                  </ol>
                ) : <div className="panel-empty">No evidence was returned for this incident.</div>}
              </section>
            </>
          ) : null}
        </main>

        <aside className="right-rail" aria-label="Review and context">
          <section className="rail-section proposal-section" aria-labelledby="proposals-title">
            <div className="rail-heading">
              <div><p className="eyebrow">Human review</p><h2 id="proposals-title">Proposed actions</h2></div>
              <span className="review-icon" aria-hidden="true">✓</span>
            </div>
            {detail && (detail.proposals.length > 0 || answer?.proposal) ? (
              <div className="proposal-stack">
                {[...detail.proposals, ...(answer?.proposal ? [answer.proposal] : [])]
                  .filter((proposal, index, all) => all.findIndex((entry) => entry.id === proposal.id) === index)
                  .map((proposal) => {
                    const isDecided = ["approved", "rejected"].includes(proposal.status.toLowerCase());
                    return (
                      <article className="proposal-card" key={proposal.id}>
                        <div className="proposal-topline"><span className="proposal-state">{proposal.status}</span>{proposal.risk ? <span className="risk-label">{proposal.risk} risk</span> : null}</div>
                        <h3>{proposal.title || "Proposed action"}</h3>
                        <p>{proposal.description || (proposal.arguments ? JSON.stringify(proposal.arguments) : "No action details were returned.")}</p>
                        <div className="simulated-action-notice">Simulated action — no production changes</div>
                        {proposal.actionType ? <div className="proposal-action-type">{humanizeActionType(proposal.actionType)}</div> : null}
                        {proposal.rationale ? <div className="proposal-rationale"><span>WHY THIS</span><p>{proposal.rationale}</p></div> : null}
                        {proposal.evidenceIds?.length ? (
                          <div className="proposal-evidence">
                            <span>SOURCES</span>
                            {proposal.evidenceIds.map((evidenceId) => (
                              <a key={evidenceId} href={`#evidence-${encodeURIComponent(evidenceId)}`} aria-label={`Evidence source ${evidenceId}`}>
                                {evidenceId}
                              </a>
                            ))}
                          </div>
                        ) : null}
                        {proposal.impact ? <p className="proposal-impact"><strong>Expected impact</strong>{proposal.impact}</p> : null}
                        {!isDecided ? (
                          <div className="decision-actions">
                            <button
                              className="button button-approve"
                              disabled={Boolean(busyProposalId)}
                              onClick={async () => {
                                setBusyProposalId(proposal.id);
                                setDecisionError("");
                                setDecisionNotice("");
                                let saved = false;
                                try {
                                  const decisionResult = await requestJson<{ proposal: Proposal }>(`/api/proposals/${encodeURIComponent(proposal.id)}/decision`, {
                                    method: "POST",
                                    body: JSON.stringify({ decision: "approved" }),
                                  });
                                  saved = true;
                                  const decidedProposal = decisionResult.proposal;
                                  setDetail(detail ? { ...detail, proposals: mergeProposal(detail.proposals, decidedProposal) } : detail);
                                  setAnswer(answer?.proposal?.id === proposal.id ? { ...answer, proposal: decidedProposal } : answer);
                                  const updated = await requestJson<IncidentDetails>(`/api/incidents/${encodeURIComponent(selectedId)}`);
                                  const refreshedProposal = updated.proposals.find((entry) => entry.id === proposal.id) || decidedProposal;
                                  setDetail({ ...updated, proposals: mergeProposal(updated.proposals, refreshedProposal) });
                                  setAnswer(answer?.proposal?.id === proposal.id ? { ...answer, proposal: refreshedProposal } : answer);
                                  setDecisionNotice("Approval recorded and audit history refreshed.");
                                } catch (error) {
                                  const message = error instanceof Error ? error.message : "Unable to update this proposal.";
                                  if (error instanceof Error && "status" in error && error.status === 401) {
                                    setAuthRequired(true);
                                    setIncidents([]);
                                    setSelectedId("");
                                    setDetail(null);
                                  } else if (saved) setDecisionNotice(`Approval recorded, but the latest incident state could not be refreshed: ${message}`);
                                  else setDecisionError(message);
                                } finally {
                                  setBusyProposalId("");
                                }
                              }}
                            >{busyProposalId === proposal.id ? "Saving…" : "Approve"}</button>
                            <button
                              className="button button-reject"
                              disabled={Boolean(busyProposalId)}
                              onClick={async () => {
                                setBusyProposalId(proposal.id);
                                setDecisionError("");
                                setDecisionNotice("");
                                let saved = false;
                                try {
                                  const decisionResult = await requestJson<{ proposal: Proposal }>(`/api/proposals/${encodeURIComponent(proposal.id)}/decision`, {
                                    method: "POST",
                                    body: JSON.stringify({ decision: "rejected" }),
                                  });
                                  saved = true;
                                  const decidedProposal = decisionResult.proposal;
                                  setDetail(detail ? { ...detail, proposals: mergeProposal(detail.proposals, decidedProposal) } : detail);
                                  setAnswer(answer?.proposal?.id === proposal.id ? { ...answer, proposal: decidedProposal } : answer);
                                  const updated = await requestJson<IncidentDetails>(`/api/incidents/${encodeURIComponent(selectedId)}`);
                                  const refreshedProposal = updated.proposals.find((entry) => entry.id === proposal.id) || decidedProposal;
                                  setDetail({ ...updated, proposals: mergeProposal(updated.proposals, refreshedProposal) });
                                  setAnswer(answer?.proposal?.id === proposal.id ? { ...answer, proposal: refreshedProposal } : answer);
                                  setDecisionNotice("Rejection recorded and audit history refreshed.");
                                } catch (error) {
                                  const message = error instanceof Error ? error.message : "Unable to update this proposal.";
                                  if (error instanceof Error && "status" in error && error.status === 401) {
                                    setAuthRequired(true);
                                    setIncidents([]);
                                    setSelectedId("");
                                    setDetail(null);
                                  } else if (saved) setDecisionNotice(`Rejection recorded, but the latest incident state could not be refreshed: ${message}`);
                                  else setDecisionError(message);
                                } finally {
                                  setBusyProposalId("");
                                }
                              }}
                            >{busyProposalId === proposal.id ? "Saving…" : "Reject"}</button>
                          </div>
                        ) : <div className="decision-complete">Decision recorded: {proposal.status}</div>}
                      </article>
                    );
                  })}
              </div>
            ) : <div className="rail-empty"><span className="rail-empty-icon">◇</span><p>No proposed actions</p><span>Actions returned by an investigation will appear here for human review.</span></div>}
            {decisionError ? <p className="inline-error" role="alert">{decisionError}</p> : null}
            {decisionNotice ? <p className="success-note" role="status">{decisionNotice}</p> : null}
          </section>

          <section className="rail-section runbook-section" aria-labelledby="runbook-title">
            <div className="rail-heading"><div><p className="eyebrow">Operational guide</p><h2 id="runbook-title">Runbook</h2></div><span className="book-icon" aria-hidden="true">▤</span></div>
            {detail?.runbook ? (
              <div className="runbook-card">
                <h3>{detail.runbook.title || detail.runbook.service || "Incident runbook"}</h3>
                {detail.runbook.summary ? <p>{detail.runbook.summary}</p> : null}
                {detail.runbook.steps?.length ? <ol>{detail.runbook.steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol> : detail.runbook.content ? <p className="runbook-content">{detail.runbook.content}</p> : <p className="quiet-note">No steps were returned.</p>}
                {detail.runbook.url && /^https?:\/\//i.test(detail.runbook.url) ? <a className="runbook-link" href={detail.runbook.url} target="_blank" rel="noopener noreferrer">Open runbook <span aria-hidden="true">↗</span></a> : null}
              </div>
            ) : <div className="rail-empty rail-empty-compact"><p>No runbook attached</p><span>Runbook guidance will appear when provided by the incident service.</span></div>}
          </section>

          <section className="rail-section audit-section" aria-labelledby="audit-title">
            <div className="rail-heading"><div><p className="eyebrow">Decision history</p><h2 id="audit-title">Audit trail</h2></div><span className="audit-icon" aria-hidden="true">◷</span></div>
            {detail?.audit.length ? (
              <ol className="audit-list">{detail.audit.map((entry) => <li key={entry.id}><span className="audit-dot" aria-hidden="true" /><div><strong>{entry.action || entry.eventType || "Event"}</strong><p>{entry.detail || (entry.metadata ? JSON.stringify(entry.metadata) : entry.actor)}</p><span>{entry.actor} <span aria-hidden="true">·</span> {formatDate(entry.occurredAt || entry.createdAt)}</span></div></li>)}</ol>
            ) : <div className="rail-empty rail-empty-compact"><p>No review history yet</p><span>Human decisions and system activity will be recorded here.</span></div>}
          </section>
          <p className="rail-footnote">Actions require your review. No production systems are changed by this workspace.</p>
        </aside>
      </div>
    </div>
  );
}
