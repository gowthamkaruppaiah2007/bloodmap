import { useEffect, useState } from "react";
import { Sparkles, CheckCircle2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { BLOOD_GROUPS } from "@/lib/donors";
import Navbar from "@/components/Navbar";

export default function DonorEligibility() {
  const [testAge, setTestAge] = useState<number | string>(25);
  const [testWeight, setTestWeight] = useState<number | string>(65);
  const [testHgb, setTestHgb] = useState<number | string>(14.2);
  const [testBg, setTestBg] = useState<string>("O+");
  const [evalResult, setEvalResult] = useState<{
    status: "Eligible" | "Not Eligible";
    confidence: number;
    reasons: string[];
  } | null>(null);

  useEffect(() => {
    document.title = "AI Donor Eligibility Evaluator · BloodMap AI";
  }, []);

  function handleEvaluateEligibility(e: React.FormEvent) {
    e.preventDefault();
    const ageVal = typeof testAge === "number" ? testAge : parseFloat(String(testAge));
    const weightVal = typeof testWeight === "number" ? testWeight : parseFloat(String(testWeight));
    const hgbVal = typeof testHgb === "number" ? testHgb : parseFloat(String(testHgb));

    const reasons: string[] = [];
    let eligible = true;

    if (!Number.isFinite(ageVal) || ageVal < 18 || ageVal > 65) {
      eligible = false;
      reasons.push(
        `Age must be between 18 and 65 years (given: ${Number.isFinite(ageVal) ? ageVal : "invalid"})`,
      );
    } else {
      reasons.push(`Age ${ageVal} is within eligible donor range (18–65 years)`);
    }

    if (!Number.isFinite(weightVal) || weightVal < 50) {
      eligible = false;
      reasons.push(
        `Weight must be at least 50 kg (given: ${Number.isFinite(weightVal) ? weightVal : "invalid"} kg)`,
      );
    } else {
      reasons.push(`Weight ${weightVal} kg meets minimum requirement (>= 50 kg)`);
    }

    if (!Number.isFinite(hgbVal) || hgbVal < 12.5) {
      eligible = false;
      reasons.push(
        `Hemoglobin level must be >= 12.5 g/dL (given: ${Number.isFinite(hgbVal) ? hgbVal : "invalid"} g/dL)`,
      );
    } else {
      reasons.push(`Hemoglobin ${hgbVal} g/dL is healthy for blood donation`);
    }

    reasons.push(`Recorded blood group: ${testBg}`);

    const confidence = eligible ? 0.88 : 0.82;
    setEvalResult({
      status: eligible ? "Eligible" : "Not Eligible",
      confidence,
      reasons,
    });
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

          <form
            onSubmit={handleEvaluateEligibility}
            className="grid sm:grid-cols-2 md:grid-cols-4 gap-4 pt-2"
          >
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

            <div className="sm:col-span-2 md:col-span-4 flex justify-end pt-2">
              <Button type="submit" className="shadow-glow px-6 w-full sm:w-auto">
                <Sparkles className="w-4 h-4 mr-2" /> Evaluate Eligibility
              </Button>
            </div>
          </form>

          {evalResult && (
            <div
              className={`mt-4 p-4 rounded-2xl border ${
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

              <ul className="mt-3 text-xs space-y-1 pl-6 list-disc opacity-90">
                {evalResult.reasons.map((r, idx) => (
                  <li key={idx}>{r}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
