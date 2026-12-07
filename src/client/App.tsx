import React, { useCallback, useEffect, useState } from "react";
import type {
  CampaignPackage,
  ContentExperimentEvaluation,
  QueuePreview
} from "../shared/types.js";
import {
  fetchCampaignPackage,
  fetchExperiments,
  fetchQueuePreview,
  fetchQueueState,
  fetchReviewerStatus,
  resetDemoData,
  signInReviewer,
  signOutReviewer,
  type QueueStatePayload,
  type ReviewerAuthStatus
} from "./api.js";
import { CampaignReviewTab } from "./components/CampaignReviewTab.js";
import { ContentExperimentsTab } from "./components/ContentExperimentsTab.js";
import { QueuePlannerTab } from "./components/QueuePlannerTab.js";

type TabKey = "planner" | "campaign" | "experiments";

export const App: React.FC = () => {
  const [tab, setTab] = useState<TabKey>("planner");
  const [queueState, setQueueState] = useState<QueueStatePayload | null>(null);
  const [activePreview, setActivePreview] = useState<QueuePreview | null>(null);
  const [campaign, setCampaign] = useState<CampaignPackage | null>(null);
  const [experiments, setExperiments] = useState<ContentExperimentEvaluation[]>([]);
  const [reviewerAuth, setReviewerAuth] = useState<ReviewerAuthStatus>({
    authenticated: false,
    reviewerName: null,
    signInConfigured: false
  });
  const [showSignIn, setShowSignIn] = useState(false);
  const [signInName, setSignInName] = useState("Alex (Social Manager)");
  const [signInPasscode, setSignInPasscode] = useState("");
  const [signInError, setSignInError] = useState<string | null>(null);
  const [signInBusy, setSignInBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resetting, setResetting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [q, c, exps, revStatus] = await Promise.all([
        fetchQueueState(),
        fetchCampaignPackage(),
        fetchExperiments(),
        fetchReviewerStatus()
      ]);
      setQueueState(q);
      setCampaign(c);
      setExperiments(exps);
      setReviewerAuth(revStatus);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load workbench data.");
    }
  }, []);

  useEffect(() => {
    void (async () => {
      await loadAll();
      const params = new URLSearchParams(window.location.search);
      const previewId = params.get("previewId");
      if (previewId) {
        const found = await fetchQueuePreview(previewId);
        if (found) {
          setActivePreview(found);
          setTab("planner");
        }
      }
    })();
  }, [loadAll]);

  const handleReset = async () => {
    setResetting(true);
    try {
      await resetDemoData();
      setActivePreview(null);
      await loadAll();
    } finally {
      setResetting(false);
    }
  };

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setSignInBusy(true);
    setSignInError(null);
    try {
      const res = await signInReviewer({
        reviewerName: signInName,
        passcode: signInPasscode
      });
      if (!res.ok) {
        setSignInError(res.message ?? "Reviewer sign-in failed.");
        return;
      }
      setSignInPasscode("");
      setShowSignIn(false);
      const updated = await fetchReviewerStatus();
      setReviewerAuth(updated);
    } finally {
      setSignInBusy(false);
    }
  };

  const handleSignOut = async () => {
    await signOutReviewer();
    const updated = await fetchReviewerStatus();
    setReviewerAuth(updated);
  };

  const handleOpenPlannedTrial = async (preview: QueuePreview) => {
    setActivePreview(preview);
    await loadAll();
    setTab("planner");
  };

  return (
    <>
      <header className="app-header">
        <div className="header-inner">
          <div className="header-top">
            <div className="brand-wrap">
              <div className="brand-mark" aria-hidden="true">
                BW
              </div>
              <div>
                <div className="brand-title">Buffer Product Workbench</div>
                <div className="brand-sub">
                  Independent local prototype · Notes 2.0 synthetic launch · Zero live posting
                </div>
              </div>
            </div>
            <div className="header-actions">
              {reviewerAuth.authenticated ? (
                <>
                  <span className="pill pill-green">Reviewer: {reviewerAuth.reviewerName}</span>
                  <button type="button" className="btn btn-sm" onClick={handleSignOut}>
                    Sign Out
                  </button>
                </>
              ) : (
                <>
                  <span className="pill">Preview-only</span>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSignInError(null);
                      setShowSignIn((v) => !v);
                    }}
                  >
                    Reviewer Sign-In
                  </button>
                </>
              )}
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                disabled={resetting}
                onClick={handleReset}
              >
                {resetting ? "Resetting..." : "Reset Demo"}
              </button>
            </div>
          </div>

          <nav className="nav-tabs" aria-label="Workbench sections">
            <button
              type="button"
              className={`nav-tab ${tab === "planner" ? "active" : ""}`}
              onClick={() => setTab("planner")}
            >
              Queue Planner
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === "campaign" ? "active" : ""}`}
              onClick={() => setTab("campaign")}
            >
              Campaign Review
              {campaign && campaign.summary.needsReapproval > 0 && (
                <span className="nav-dot" aria-label={`${campaign.summary.needsReapproval} needs re-approval`}>
                  {campaign.summary.needsReapproval}
                </span>
              )}
            </button>
            <button
              type="button"
              className={`nav-tab ${tab === "experiments" ? "active" : ""}`}
              onClick={() => setTab("experiments")}
            >
              Content Experiments
            </button>
          </nav>
        </div>
      </header>

      <main className="main-container">
        {showSignIn && !reviewerAuth.authenticated && (
          <div className="card">
            <div className="card-header">
              <div>
                <h2 className="card-title">Authenticated Reviewer Sign-In</h2>
                <p className="card-sub">
                  Ordinary page loads start in preview-only mode. Enter the operator-provisioned{" "}
                  <code className="mono">BUFFER_REVIEWER_PASSCODE</code> to authorize Apply grants.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setShowSignIn(false)}
              >
                Close
              </button>
            </div>
            {!reviewerAuth.signInConfigured ? (
              <div className="banner banner-amber">
                <div>
                  <strong>Preview-only server:</strong>{" "}
                  <code className="mono">BUFFER_REVIEWER_PASSCODE</code> is not set in the server
                  environment. You can still browse and generate previews; Apply stays disabled.
                </div>
              </div>
            ) : (
              <form onSubmit={handleSignIn}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: "1fr 1fr auto",
                    gap: 10,
                    alignItems: "end"
                  }}
                >
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label" htmlFor="reviewer-name-input">
                      Reviewer name
                    </label>
                    <input
                      id="reviewer-name-input"
                      className="input"
                      value={signInName}
                      onChange={(e) => setSignInName(e.target.value)}
                    />
                  </div>
                  <div className="field-group" style={{ marginBottom: 0 }}>
                    <label className="field-label" htmlFor="reviewer-passcode-input">
                      Operator passcode
                    </label>
                    <input
                      id="reviewer-passcode-input"
                      type="password"
                      autoComplete="off"
                      className="input"
                      placeholder="Enter operator passcode"
                      value={signInPasscode}
                      onChange={(e) => setSignInPasscode(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={signInBusy || !signInPasscode.trim()}
                  >
                    {signInBusy ? "Signing in..." : "Sign In as Reviewer"}
                  </button>
                </div>
                {signInError && (
                  <div
                    role="alert"
                    style={{ marginTop: 8, fontSize: 12.5, color: "var(--red-text)", fontWeight: 500 }}
                  >
                    {signInError}
                  </div>
                )}
              </form>
            )}
          </div>
        )}

        {error && (
          <div className="banner banner-red" role="alert">
            <span>{error}</span>
          </div>
        )}

        {tab === "planner" && queueState && (
          <QueuePlannerTab
            queueState={queueState}
            activePreview={activePreview}
            reviewerAuth={reviewerAuth}
            onRequestSignIn={() => setShowSignIn(true)}
            onSelectPreview={setActivePreview}
            onRefreshState={loadAll}
          />
        )}

        {tab === "campaign" && campaign && (
          <CampaignReviewTab campaign={campaign} onRefresh={loadAll} />
        )}

        {tab === "experiments" && experiments.length > 0 && (
          <ContentExperimentsTab
            experiments={experiments}
            onRefresh={loadAll}
            onOpenPlannedTrial={handleOpenPlannedTrial}
          />
        )}
      </main>
    </>
  );
};
