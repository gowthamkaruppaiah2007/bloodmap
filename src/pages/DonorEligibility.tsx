import { useEffect, useRef, useState } from "react";
import { Sparkles, CheckCircle2, XCircle, Droplet, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { BLOOD_GROUPS } from "@/lib/donors";
import {
  playMatchSuccessSound,
  playNotEligibleSound,
  playScanPulseSound,
  playVibrationSound,
  triggerMatchSuccessVibration,
  triggerVibration,
} from "@/lib/device";
import Navbar from "@/components/Navbar";

const ELIGIBILITY_SCAN_STEPS = [
  "Checking age, weight & hemoglobin thresholds…",
  "Calculating donation gap (90 vs 120 days)…",
  "Screening recent illness & procedure history…",
  "Computing AI eligibility decision…",
];

export default function DonorEligibility() {
  const [testAge, setTestAge] = useState<number | string>(25);
  const [testWeight, setTestWeight] = useState<number | string>(65);
  const [testHgb, setTestHgb] = useState<number | string>(14.2);
  const [testBg, setTestBg] = useState<string>("O+");
  const [gender, setGender] = useState<"Male" | "Female">("Male");
  const [lastDonationDate, setLastDonationDate] = useState<string>("");
  const [recentFeverOrAntibiotics, setRecentFeverOrAntibiotics] = useState(false);
  const [recentTattooOrSurgery, setRecentTattooOrSurgery] = useState(false);
  const [recentAlcohol, setRecentAlcohol] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [scanStep, setScanStep] = useState(0);
  const [scanProgress, setScanProgress] = useState(0);
  const [revealKey, setRevealKey] = useState(0);
  const [evalResult, setEvalResult] = useState<{
    status: "Eligible" | "Not Eligible";
    confidence: number;
    deferralReasons: string[];
    passedChecks: string[];
    unitsPerDonation: number;
    volumeMl: number;
    maxUnitsPerYear: number;
  } | null>(null);

  const mountedRef = useRef(true);
  const scanIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const buzzTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    document.title = "AI Donor Eligibility Evaluator · BloodMap AI";
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
      if (buzzTimeoutRef.current) clearTimeout(buzzTimeoutRef.current);
      if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);
    };
  }, []);

  const todayIso = (() => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  })();

  function handleEvaluateEligibility(e: React.FormEvent) {
    e.preventDefault();
    if (evaluating) return;

    if (scanIntervalRef.current) clearInterval(scanIntervalRef.current);
    if (buzzTimeoutRef.current) clearTimeout(buzzTimeoutRef.current);
    if (finishTimeoutRef.current) clearTimeout(finishTimeoutRef.current);

    const ageVal = typeof testAge === "number" ? testAge : parseFloat(String(testAge));
    const weightVal = typeof testWeight === "number" ? testWeight : parseFloat(String(testWeight));
    const hgbVal = typeof testHgb === "number" ? testHgb : parseFloat(String(testHgb));
    const minGapDays = gender === "Female" ? 120 : 90;

    const deferralReasons: string[] = [];
    const passedChecks: string[] = [];
    let eligible = true;

    if (!Number.isFinite(ageVal) || ageVal < 18 || ageVal > 65) {
      eligible = false;
      deferralReasons.push(
        `Age must be between 18 and 65 years (given: ${Number.isFinite(ageVal) ? ageVal : "invalid"})`,
      );
    } else {
      passedChecks.push(`Age ${ageVal} is within eligible donor range (18–65 years)`);
    }

    if (!Number.isFinite(weightVal) || weightVal < 50) {
      eligible = false;
      deferralReasons.push(
        `Weight must be at least 50 kg (given: ${Number.isFinite(weightVal) ? weightVal : "invalid"} kg)`,
      );
    } else {
      passedChecks.push(`Weight ${weightVal} kg meets minimum requirement (>= 50 kg)`);
    }

    if (!Number.isFinite(hgbVal) || hgbVal < 12.5) {
      eligible = false;
      deferralReasons.push(
        `Hemoglobin level must be >= 12.5 g/dL (given: ${Number.isFinite(hgbVal) ? hgbVal : "invalid"} g/dL)`,
      );
    } else {
      passedChecks.push(`Hemoglobin ${hgbVal} g/dL is healthy for blood donation`);
    }

    // Donation gap check (Male: 90 days, Female: 120 days)
    if (lastDonationDate) {
      const lastDate = new Date(`${lastDonationDate}T00:00:00`);
      const today = new Date();
      today.setHours(0, 0, 0, 0);

      if (Number.isNaN(lastDate.getTime())) {
        eligible = false;
        deferralReasons.push("Invalid last donation date provided.");
      } else if (lastDate > today) {
        eligible = false;
        deferralReasons.push("Last donation date cannot be in the future.");
      } else {
        const diffDays = Math.floor((today.getTime() - lastDate.getTime()) / (1000 * 60 * 60 * 24));
        if (diffDays < minGapDays) {
          eligible = false;
          const remainingDays = minGapDays - diffDays;
          const nextEligibleDate = new Date(lastDate);
          nextEligibleDate.setDate(nextEligibleDate.getDate() + minGapDays);
          deferralReasons.push(
            `Last donation was ${diffDays} day${diffDays === 1 ? "" : "s"} ago. Required gap for ${gender} donors is ${minGapDays} days (wait ${remainingDays} more day${remainingDays === 1 ? "" : "s"}; eligible on ${nextEligibleDate.toLocaleDateString()}).`,
          );
        } else {
          passedChecks.push(
            `Last donation was ${diffDays} days ago — meets the ${minGapDays}-day gap for ${gender} donors.`,
          );
        }
      }
    } else {
      passedChecks.push(
        `No recent donation date provided (minimum gap for ${gender} donors is ${minGapDays} days).`,
      );
    }

    // Recent health & procedure checks
    if (recentFeverOrAntibiotics) {
      eligible = false;
      deferralReasons.push(
        "Fever, cold, or antibiotics reported in the last 1 week (please wait until fully recovered).",
      );
    }
    if (recentTattooOrSurgery) {
      eligible = false;
      deferralReasons.push(
        "Tattoo, piercing, or major surgery reported in the last 6 months (temporary 6-month deferral).",
      );
    }
    if (recentAlcohol) {
      eligible = false;
      deferralReasons.push(
        "Alcohol consumed in the last 24 hours (please wait at least 24 hours before donating).",
      );
    }
    if (!recentFeverOrAntibiotics && !recentTattooOrSurgery && !recentAlcohol) {
      passedChecks.push("No recent illness, procedures, or alcohol deferral factors reported.");
    }

    passedChecks.push(`Recorded blood group: ${testBg} · Gender: ${gender}`);
    const confidence = eligible ? 0.91 : 0.87;
    const unitsPerDonation = eligible ? 1 : 0;
    const volumeMl = eligible ? (weightVal >= 55 ? 450 : 350) : 0;
    const maxUnitsPerYear = gender === "Female" ? 3 : 4;

    // Immediate tactile vibration + double-buzz sound on submit
    void triggerVibration([60, 40, 100]);
    playVibrationSound(110, 0.16);
    buzzTimeoutRef.current = setTimeout(() => {
      if (mountedRef.current) {
        playVibrationSound(140, 0.15);
      }
    }, 150);

    setEvalResult(null);
    setEvaluating(true);
    setScanStep(0);
    setScanProgress(14);

    let currentStep = 0;
    scanIntervalRef.current = setInterval(() => {
      if (!mountedRef.current) return;
      currentStep = Math.min(ELIGIBILITY_SCAN_STEPS.length - 1, currentStep + 1);
      setScanStep(currentStep);
      setScanProgress((prev) => Math.min(92, prev + 22));
      void triggerVibration(25);
      playScanPulseSound();
    }, 520);

    finishTimeoutRef.current = setTimeout(() => {
      if (scanIntervalRef.current) {
        clearInterval(scanIntervalRef.current);
        scanIntervalRef.current = null;
      }
      if (!mountedRef.current) return;

      setScanProgress(100);
      setEvaluating(false);
      setEvalResult({
        status: eligible ? "Eligible" : "Not Eligible",
        confidence,
        deferralReasons,
        passedChecks,
        unitsPerDonation,
        volumeMl,
        maxUnitsPerYear,
      });
      setRevealKey((k) => k + 1);

      if (eligible) {
        void triggerMatchSuccessVibration();
        playMatchSuccessSound();
      } else {
        void triggerVibration([100, 50, 100]);
        playNotEligibleSound();
      }

      setTimeout(() => {
        resultRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      }, 60);
    }, 2100);
  }

  return (
    <div className="min-h-screen bg-[var(--gradient-soft)] flex flex-col">
      <Navbar />

      <main className="max-w-4xl mx-auto px-4 py-6 sm:py-10 space-y-6 flex-1 w-full">
        <section>
          <h1 className="text-2xl sm:text-3xl font-extrabold flex items-center gap-2">
            <Sparkles className="w-7 h-7 text-primary shrink-0" /> AI Donor Eligibility Evaluator
          </h1>
          <p className="text-muted-foreground text-xs sm:text-sm mt-1">
            Instantly check your eligibility to donate blood based on medical parameters.
          </p>
        </section>

        <section className="glass-card rounded-3xl p-5 sm:p-8 border border-border shadow-lg space-y-4">
          <div className="flex items-center gap-3 border-b border-border pb-3">
            <div className="w-10 h-10 rounded-xl bg-primary/10 flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5 text-primary" />
            </div>
            <div>
              <h2 className="text-lg font-bold">Check Eligibility</h2>
              <p className="text-xs text-muted-foreground">
                Enter your basic health details for an instant screening result
              </p>
            </div>
          </div>

          <form onSubmit={handleEvaluateEligibility} className="space-y-5 pt-2">
            <div className="grid sm:grid-cols-2 md:grid-cols-4 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="t-age" className="font-semibold text-xs">
                  Age (Years)
                </Label>
                <Input
                  id="t-age"
                  type="number"
                  min={15}
                  max={80}
                  value={testAge}
                  onChange={(e) => setTestAge(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-weight" className="font-semibold text-xs">
                  Weight (kg)
                </Label>
                <Input
                  id="t-weight"
                  type="number"
                  min={30}
                  max={150}
                  value={testWeight}
                  onChange={(e) => setTestWeight(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-hgb" className="font-semibold text-xs">
                  Hemoglobin (g/dL)
                </Label>
                <Input
                  id="t-hgb"
                  type="number"
                  step="0.1"
                  min={5}
                  max={20}
                  value={testHgb}
                  onChange={(e) => setTestHgb(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="t-bg" className="font-semibold text-xs">
                  Blood Group
                </Label>
                <select
                  id="t-bg"
                  value={testBg}
                  onChange={(e) => setTestBg(e.target.value)}
                  className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm focus:ring-2 focus:ring-primary"
                >
                  {BLOOD_GROUPS.map((bg) => (
                    <option key={bg} value={bg}>
                      {bg}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label htmlFor="t-gender" className="font-semibold text-xs">
                  Gender (Donation gap: {gender === "Female" ? "120" : "90"} days)
                </Label>
                <select
                  id="t-gender"
                  value={gender}
                  onChange={(e) => setGender(e.target.value as "Male" | "Female")}
                  className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm focus:ring-2 focus:ring-primary"
                >
                  <option value="Male">Male (90-day gap)</option>
                  <option value="Female">Female (120-day gap)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="t-last-donation" className="font-semibold text-xs">
                  Last Donation Date (Optional)
                </Label>
                <Input
                  id="t-last-donation"
                  type="date"
                  max={todayIso}
                  value={lastDonationDate}
                  onChange={(e) => setLastDonationDate(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-3 rounded-2xl border border-border bg-muted/30 p-4">
              <div>
                <h3 className="font-semibold text-sm">Recent Health / Procedures</h3>
                <p className="text-xs text-muted-foreground">
                  Check any box that applies (leave unchecked for No)
                </p>
              </div>

              <label
                htmlFor="chk-fever"
                className="flex items-start gap-3 rounded-xl border border-border/70 bg-background/60 p-3 cursor-pointer hover:bg-muted/50 transition"
              >
                <Checkbox
                  id="chk-fever"
                  checked={recentFeverOrAntibiotics}
                  onCheckedChange={(checked) => setRecentFeverOrAntibiotics(checked === true)}
                  className="mt-0.5"
                />
                <span className="text-sm leading-snug flex-1">
                  Fever, cold, or antibiotics in the last 1 week?
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    recentFeverOrAntibiotics
                      ? "bg-rose-500/15 text-rose-600"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {recentFeverOrAntibiotics ? "Yes" : "No"}
                </span>
              </label>

              <label
                htmlFor="chk-tattoo"
                className="flex items-start gap-3 rounded-xl border border-border/70 bg-background/60 p-3 cursor-pointer hover:bg-muted/50 transition"
              >
                <Checkbox
                  id="chk-tattoo"
                  checked={recentTattooOrSurgery}
                  onCheckedChange={(checked) => setRecentTattooOrSurgery(checked === true)}
                  className="mt-0.5"
                />
                <span className="text-sm leading-snug flex-1">
                  Tattoo, piercing, or major surgery in the last 6 months?
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    recentTattooOrSurgery
                      ? "bg-rose-500/15 text-rose-600"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {recentTattooOrSurgery ? "Yes" : "No"}
                </span>
              </label>

              <label
                htmlFor="chk-alcohol"
                className="flex items-start gap-3 rounded-xl border border-border/70 bg-background/60 p-3 cursor-pointer hover:bg-muted/50 transition"
              >
                <Checkbox
                  id="chk-alcohol"
                  checked={recentAlcohol}
                  onCheckedChange={(checked) => setRecentAlcohol(checked === true)}
                  className="mt-0.5"
                />
                <span className="text-sm leading-snug flex-1">
                  Consumed alcohol in the last 24 hours?
                </span>
                <span
                  className={`text-xs font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                    recentAlcohol
                      ? "bg-rose-500/15 text-rose-600"
                      : "bg-muted text-muted-foreground"
                  }`}
                >
                  {recentAlcohol ? "Yes" : "No"}
                </span>
              </label>
            </div>

            <div className="flex justify-end pt-1">
              <Button
                type="submit"
                disabled={evaluating}
                className="ai-match-btn gradient-hero text-white font-bold px-6 py-5 rounded-xl w-full sm:w-auto hover:scale-105 active:scale-95 transition-transform disabled:opacity-70 disabled:hover:scale-100 cursor-pointer"
              >
                <Sparkles className={`w-4 h-4 mr-2 ${evaluating ? "animate-spin" : ""}`} />
                {evaluating ? "Evaluating…" : "Evaluate Eligibility"}
              </Button>
            </div>
          </form>

          {evaluating && (
            <div className="mt-4 rounded-3xl p-8 sm:p-10 text-center flex flex-col items-center justify-center space-y-5 border border-primary/25 bg-gradient-to-r from-primary/5 via-rose-500/10 to-primary/5 relative overflow-hidden">
              <div className="relative w-24 h-24 flex items-center justify-center">
                <span className="absolute inset-0 rounded-full border-2 border-primary/50 ai-radar-ring" />
                <span className="absolute inset-0 rounded-full border-2 border-primary/40 ai-radar-ring-delay-1" />
                <span className="absolute inset-0 rounded-full border-2 border-rose-500/30 ai-radar-ring-delay-2" />
                <div className="relative w-14 h-14 rounded-full gradient-hero flex items-center justify-center text-white shadow-glow ai-heartbeat">
                  <Droplet className="w-7 h-7 fill-white" />
                </div>
              </div>

              <div className="relative space-y-2 max-w-sm w-full">
                <div className="text-base sm:text-lg font-extrabold text-foreground flex items-center justify-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary animate-spin" />
                  AI Screening in Progress…
                </div>
                <p className="text-xs sm:text-sm text-muted-foreground min-h-[1.25rem]">
                  {ELIGIBILITY_SCAN_STEPS[scanStep]}
                </p>

                <div className="w-full h-2.5 rounded-full bg-primary/15 overflow-hidden relative mt-3">
                  <div
                    className="h-full rounded-full gradient-hero transition-all duration-500 ease-out relative overflow-hidden"
                    style={{ width: `${scanProgress}%` }}
                  >
                    <div className="absolute inset-y-0 w-1/2 bg-white/40 blur-sm ai-scan-bar" />
                  </div>
                </div>
              </div>
            </div>
          )}

          {!evaluating && evalResult && (
            <div
              key={revealKey}
              ref={resultRef}
              className={`ai-card-reveal mt-4 p-4 sm:p-5 rounded-2xl border ${
                evalResult.status === "Eligible"
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-950 dark:text-emerald-200"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-950 dark:text-rose-200"
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 font-bold text-lg">
                  {evalResult.status === "Eligible" ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600 shrink-0" />
                  ) : (
                    <XCircle className="w-6 h-6 text-rose-600 shrink-0" />
                  )}
                  <span>Status: {evalResult.status}</span>
                </div>
                <Badge variant={evalResult.status === "Eligible" ? "default" : "destructive"}>
                  {(evalResult.confidence * 100).toFixed(0)}% AI Confidence
                </Badge>
              </div>

              <div
                className={`mt-4 rounded-xl border p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
                  evalResult.status === "Eligible"
                    ? "bg-emerald-500/15 border-emerald-500/30"
                    : "bg-rose-500/10 border-rose-500/20"
                }`}
              >
                <div className="flex items-center gap-3">
                  <div
                    className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      evalResult.status === "Eligible"
                        ? "bg-emerald-600 text-white"
                        : "bg-rose-600/80 text-white"
                    }`}
                  >
                    <Droplet className="w-5 h-5 fill-white" />
                  </div>
                  <div>
                    <div className="text-[11px] font-bold uppercase tracking-wider opacity-80">
                      Recommended Donation Volume
                    </div>
                    <div className="text-base sm:text-lg font-extrabold">
                      {evalResult.status === "Eligible"
                        ? `${evalResult.unitsPerDonation} Unit (${evalResult.volumeMl} mL whole blood)`
                        : "0 Units (Temporarily Deferred)"}
                    </div>
                  </div>
                </div>
                {evalResult.status === "Eligible" && (
                  <div className="text-xs font-semibold sm:text-right opacity-90">
                    <div>Up to {evalResult.maxUnitsPerYear} units / year</div>
                    <div className="font-normal opacity-75">
                      Final volume confirmed by medical officer
                    </div>
                  </div>
                )}
              </div>

              {evalResult.status === "Not Eligible" && evalResult.deferralReasons.length > 0 && (
                <div className="mt-4 rounded-xl bg-rose-500/15 border border-rose-500/30 p-3.5 space-y-2">
                  <div className="flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-rose-700 dark:text-rose-300">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    Reason{evalResult.deferralReasons.length > 1 ? "s" : ""} You Are Not Eligible
                  </div>
                  <ul className="space-y-1.5">
                    {evalResult.deferralReasons.map((r, idx) => (
                      <li key={idx} className="flex items-start gap-2 text-sm font-semibold">
                        <XCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {evalResult.passedChecks.length > 0 && (
                <div className="mt-4 space-y-1.5">
                  <div className="text-[11px] font-bold uppercase tracking-wider opacity-75">
                    {evalResult.status === "Not Eligible" ? "Other Checks Passed" : "Checks Passed"}
                  </div>
                  <ul className="space-y-1 text-xs opacity-90">
                    {evalResult.passedChecks.map((r, idx) => (
                      <li key={idx} className="flex items-start gap-2">
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                        <span>{r}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
