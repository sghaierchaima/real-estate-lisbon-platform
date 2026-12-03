"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  CircleCheck,
  FileText,
  MapPin,
  Ruler,
  Search,
  Shield,
  TrendingUp,
} from "lucide-react";
import Navbar from "@/components/web/Navbar";
import Footer from "@/components/web/Footer";
import { useToast } from "@/components/ui/ToastProvider";
import type { AuthUser } from "@/lib/auth-api";
import { createLeadFromPriceChecker } from "@/lib/leads-api";
import { getStoredUser, getToken } from "@/lib/session";

type IneSaleReference = {
  name: string;
  source_area: string;
  geographic_level: string;
  source_period: string;
  source_url: string;
  price_per_sqm: number | string;
  status: string;
};

const inputClass =
  "w-full rounded-[16px] border border-[#D7DCE2] bg-[#FCFDFF] px-4 py-3.5 text-[15px] outline-none transition placeholder:text-[#9CA3AF] focus:border-[#1976D2]";

const primaryButtonClass =
  "inline-flex items-center justify-center gap-2 rounded-[16px] bg-[#1B365D] px-6 py-3.5 text-[15px] font-semibold text-white transition hover:bg-[#10284D] disabled:opacity-70";

const euroFormatter = new Intl.NumberFormat("fr-FR", {
  style: "currency",
  currency: "EUR",
  maximumFractionDigits: 0,
});

function formatEuro(value: number) {
  return euroFormatter.format(value);
}

function parseNumber(value: string) {
  const parsed = Number(value.trim().replace(/\s/g, "").replace(",", "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function isPositiveNumberInput(value: string) {
  return value === "" || (/^\d+$/.test(value) && parseNumber(value) > 0);
}

function readNumberParam(value: string | null) {
  return value && isPositiveNumberInput(value) ? value : "";
}

function normalizeLocation(value: string) {
  return value
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/\blisbon\b/g, "lisboa")
    .replace(/\boporto\b/g, "porto");
}

function getVerdict(variancePct: number) {
  if (variancePct > 8) {
    return {
      title: "Overpriced",
      badge: "Negotiation advised",
      color: "bg-[#FFF5F5] text-[#B42318]",
      explanation:
        "The asking price is meaningfully above the estimated market value.",
    };
  }

  if (variancePct < -6) {
    return {
      title: "Below market",
      badge: "Potential opportunity",
      color: "bg-[#EFF6FF] text-[#1D4ED8]",
      explanation:
        "The asking price is below the estimated market value and may be attractive.",
    };
  }

  return {
    title: "Fairly priced",
    badge: "Reasonable",
    color: "bg-[#ECFDF3] text-[#2E7D32]",
    explanation: "The asking price is close to the estimated market value.",
  };
}

function SectionCard({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`rounded-[24px] border border-[#E5E7EB] bg-white shadow-[0_8px_24px_rgba(15,35,64,0.05)] ${className}`}
    >
      {children}
    </div>
  );
}

function InputLabel({
  htmlFor,
  children,
}: {
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="mb-2 block text-[14px] font-medium text-[#0F2340]"
    >
      {children}
    </label>
  );
}

function NumberInput({
  id,
  value,
  placeholder,
  onChange,
}: {
  id: string;
  value: string;
  placeholder: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      placeholder={placeholder}
      value={value}
      onChange={(event) => {
        const nextValue = event.target.value;
        if (isPositiveNumberInput(nextValue)) {
          onChange(nextValue);
        }
      }}
      onPaste={(event) => {
        const pastedValue = event.clipboardData.getData("text").trim();
        if (!isPositiveNumberInput(pastedValue)) {
          event.preventDefault();
        }
      }}
      className={inputClass}
    />
  );
}

function ResultRow({
  label,
  value,
  strong = false,
}: {
  label: string;
  value: string;
  strong?: boolean;
}) {
  return (
    <div
      className={`flex items-center justify-between gap-4 ${
        strong
          ? "text-[17px] font-semibold text-[#0F2340]"
          : "text-[15px] text-[#4B5563]"
      }`}
    >
      <span>{label}</span>
      <span className="text-right">{value}</span>
    </div>
  );
}

function PriceCheckerPageContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const toast = useToast();

  const [askingPrice, setAskingPrice] = useState(() =>
    readNumberParam(searchParams.get("askingPrice")),
  );
  const [sizeInput, setSizeInput] = useState(() =>
    readNumberParam(searchParams.get("size")),
  );
  const [location, setLocation] = useState(
    () => searchParams.get("location") || "",
  );
  const [manualMarketPrice, setManualMarketPrice] = useState<string | null>(
    () => readNumberParam(searchParams.get("marketPrice")) || null,
  );
  const [ineReferences, setIneReferences] = useState<IneSaleReference[]>([]);
  const [loadingMarketPrice, setLoadingMarketPrice] = useState(true);
  const [marketDataError, setMarketDataError] = useState(false);
  const [savingRequest, setSavingRequest] = useState(false);

  useEffect(() => {
    const controller = new AbortController();

    async function loadIneReferences() {
      try {
        const response = await fetch("/data/ine-sale-references.json", {
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`INE references returned ${response.status}`);
        }

        const data: IneSaleReference[] = await response.json();
        if (!Array.isArray(data)) {
          throw new Error("Invalid INE reference file");
        }

        setIneReferences(data);
      } catch {
        if (!controller.signal.aborted) {
          setMarketDataError(true);
        }
      } finally {
        if (!controller.signal.aborted) {
          setLoadingMarketPrice(false);
        }
      }
    }

    void loadIneReferences();

    return () => controller.abort();
  }, []);

  useEffect(() => {
    const timeout = setTimeout(() => {
      const params = new URLSearchParams();

      if (askingPrice) params.set("askingPrice", askingPrice);
      if (manualMarketPrice) params.set("marketPrice", manualMarketPrice);
      if (sizeInput) params.set("size", sizeInput);
      if (location) params.set("location", location);

      const query = params.toString();
      router.replace(
        query ? `/tools/price-checker?${query}` : "/tools/price-checker",
        { scroll: false },
      );
    }, 300);

    return () => clearTimeout(timeout);
  }, [askingPrice, manualMarketPrice, sizeInput, location, router]);

  const asking = parseNumber(askingPrice);
  const size = parseNumber(sizeInput);
  const locationQuery = normalizeLocation(location);
  const candidate = ineReferences.find(
    (item) =>
      item.status === "available" &&
      normalizeLocation(item.name) === locationQuery,
  );
  const candidatePrice = Number(candidate?.price_per_sqm);
  const ineReference =
    manualMarketPrice === null &&
    size > 0 &&
    candidate &&
    Number.isFinite(candidatePrice) &&
    candidatePrice > 0
      ? candidate
      : null;

  const marketPrice =
    manualMarketPrice ??
    (ineReference ? String(Math.round(candidatePrice * size)) : "");
  const market = parseNumber(marketPrice);
  const canCompare = asking > 0 && market > 0 && size > 0;
  const difference = canCompare ? asking - market : 0;
  const variancePct = canCompare ? (difference / market) * 100 : 0;
  const verdict = getVerdict(variancePct);
  const differenceText = canCompare ? formatEuro(difference) : "—";
  const varianceText = canCompare
    ? `${variancePct > 0 ? "+" : ""}${variancePct.toFixed(1)}%`
    : "—";

  async function handleCreateBuyerRequest() {
    const token = getToken();
    const user = getStoredUser<AuthUser>();

    if (!token || !user) {
      toast.warning(
        "Login required",
        "Please sign in as a Buyer to create a price review request.",
      );
      return;
    }

    if (user.role !== "BUYER") {
      toast.warning(
        "Buyer account required",
        "Only Buyer accounts can create property requests.",
      );
      return;
    }

    if (!location.trim() || !canCompare) {
      toast.warning(
        "Invalid information",
        "Please enter a valid location, asking price, estimated market value and property size.",
      );
      return;
    }

    try {
      setSavingRequest(true);

      const lead = await createLeadFromPriceChecker(token, {
        location: location.trim(),
        askingPrice,
        marketPrice,
        size: sizeInput,
        verdict: verdict.title,
        variancePct: variancePct.toFixed(1),
      });

      if (lead.status === "MATCHED" || lead.autoMatching?.matched) {
        const bestMatch = lead.matches?.[0];
        const professionalName = bestMatch?.professional?.user?.fullName;
        const score = bestMatch?.score;

        if (professionalName && typeof score === "number") {
          toast.success(
            "Smart match found",
            lead.alreadyExists
              ? `${professionalName} is matched to your price review request with a ${score}% compatibility score.`
              : `${professionalName} has been automatically matched to your price review request with a ${score}% compatibility score.`,
          );
        } else if (lead.alreadyExists) {
          toast.success(
            "Price review matched",
            "Your existing request has been automatically matched with a compatible verified property valuer.",
          );
        } else {
          toast.success(
            "Property valuer matched",
            "A compatible verified property valuer has been automatically assigned to your request.",
          );
        }

        return;
      }

      if (lead.alreadyExists) {
        toast.info(
          "Request already active",
          "Smart Matching will continue looking for a compatible verified property valuer.",
        );
        return;
      }

      toast.success(
        "Price review request created",
        "Your request is active. Smart Matching will connect you with a verified property valuer when one meets the required score.",
      );
    } catch (error) {
      toast.error(
        "Unable to create request",
        error instanceof Error
          ? error.message
          : "Something went wrong while creating your request. Please try again.",
      );
    } finally {
      setSavingRequest(false);
    }
  }

  return (
    <>
      <Navbar />

      <main className="min-h-screen bg-[#F8F9FA]">
        <section className="border-b border-[#E9ECEF] bg-[#1B365D] px-6 py-3 text-center text-white md:px-12">
          <div className="mx-auto flex max-w-[1200px] items-center justify-center gap-2 text-sm font-medium">
            <Shield size={18} />
            <span>We help foreign buyers navigate Portugal.</span>
          </div>
        </section>

        <section className="px-6 py-14 md:px-12 md:py-16">
          <div className="mx-auto grid max-w-[1200px] gap-8 lg:grid-cols-[1.08fr_0.92fr]">
            <div>
              <div className="mb-4 inline-flex items-center gap-2 rounded-full border border-[#E5E7EB] bg-white px-4 py-2 text-[12px] font-semibold uppercase tracking-[0.08em] text-[#1B365D]">
                <TrendingUp size={15} />
                Price Checker
              </div>

              <h1 className="max-w-[760px] text-[40px] font-bold leading-[1.05] tracking-[-0.03em] text-[#0F2340] md:text-[54px]">
                Compare Asking Price vs Market Value
              </h1>

              <p className="mt-5 max-w-[760px] text-[18px] leading-8 text-[#4B5563]">
                Compare the asking price with an INE reference based on
                residential sales in the selected area.
              </p>

              <div className="mt-8 flex flex-wrap gap-4">
                <a
                  href="#checker"
                  className="inline-flex items-center justify-center rounded-[16px] bg-[#C9A227] px-6 py-3.5 text-[15px] font-semibold text-[#0F2340] transition hover:bg-[#E5C766]"
                >
                  Check Price
                </a>

                <button
                  type="button"
                  onClick={handleCreateBuyerRequest}
                  disabled={savingRequest}
                  className="inline-flex items-center justify-center rounded-[16px] border border-[#D7DCE2] bg-white px-6 py-3.5 text-[15px] font-semibold text-[#1B365D] transition hover:border-[#1B365D] disabled:opacity-70"
                >
                  {savingRequest ? "Creating request..." : "Create Buyer Request"}
                </button>
              </div>

              <div className="mt-8 flex flex-col gap-3 text-[15px] text-[#4B5563] md:flex-row md:flex-wrap md:gap-6">
                <div className="flex items-center gap-2">
                  <CircleCheck size={18} className="text-[#2E7D32]" />
                  <span>INE sales reference</span>
                </div>
                <div className="flex items-center gap-2">
                  <CircleCheck size={18} className="text-[#2E7D32]" />
                  <span>Buyer Request</span>
                </div>
                <div className="flex items-center gap-2">
                  <CircleCheck size={18} className="text-[#2E7D32]" />
                  <span>Automatic Smart Matching</span>
                </div>
              </div>
            </div>

            <SectionCard className="overflow-hidden">
              <div className="bg-gradient-to-br from-[#1976D2] via-[#1565C0] to-[#0D47A1] px-6 py-6 text-white md:px-7">
                <div className="flex items-center gap-3">
                  <div className="flex h-11 w-11 items-center justify-center rounded-[14px] bg-white/10">
                    <BarChart3 size={20} />
                  </div>
                  <h2 className="text-[22px] font-semibold tracking-[-0.02em]">
                    Price verdict
                  </h2>
                </div>

                <div className="mt-6 grid gap-6 md:grid-cols-2">
                  <div>
                    <p className="text-[14px] text-white/75">Asking price</p>
                    <p className="mt-1 text-[34px] font-bold tracking-[-0.03em]">
                      {asking > 0 ? formatEuro(asking) : "—"}
                    </p>
                  </div>
                  <div>
                    <p className="text-[14px] text-white/75">Estimated market value</p>
                    <p className="mt-1 text-[34px] font-bold tracking-[-0.03em]">
                      {market > 0 ? formatEuro(market) : "—"}
                    </p>
                  </div>
                </div>
              </div>

              <div className="bg-white p-6 md:p-7" aria-live="polite">
                <div
                  className={`mb-5 inline-flex rounded-full px-3 py-1 text-[12px] font-semibold ${
                    canCompare ? verdict.color : "bg-[#F3F4F6] text-[#6B7280]"
                  }`}
                >
                  {canCompare ? verdict.badge : "Waiting for your data"}
                </div>

                <div className="space-y-4">
                  <ResultRow label="Difference" value={differenceText} />
                  <ResultRow label="Variance" value={varianceText} />
                  <div className="h-px bg-[#E9ECEF]" />
                  <ResultRow
                    label="Verdict"
                    value={canCompare ? verdict.title : "—"}
                    strong
                  />
                </div>

                <div className="mt-6 rounded-[16px] border border-[#E9ECEF] bg-[#F8F9FA] p-4">
                  <p className="text-[14px] leading-6 text-[#4B5563]">
                    {canCompare
                      ? verdict.explanation
                      : "Enter a valid asking price, estimated market value and property size to compare them."}
                  </p>
                </div>
              </div>
            </SectionCard>
          </div>
        </section>

        <section id="checker" className="px-6 pb-14 md:px-12">
          <div className="mx-auto grid max-w-[1200px] gap-8 lg:grid-cols-[0.95fr_1.05fr]">
            <SectionCard className="p-7 md:p-8">
              <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#1B365D]">
                Inputs
              </p>
              <h2 className="mt-3 text-[28px] font-bold leading-[1.15] tracking-[-0.03em] text-[#0F2340]">
                Compare the numbers
              </h2>
              <p className="mt-3 text-[14px] text-[#6B7280]">
                For covered areas, the reference is the INE median sale price
                per square metre multiplied by the property size.
              </p>

              <div className="mt-6 grid gap-5 md:grid-cols-2">
                <div className="md:col-span-2">
                  <InputLabel htmlFor="price-checker-location">Location</InputLabel>
                  <div className="flex items-center gap-3">
                    <input
                      id="price-checker-location"
                      type="text"
                      placeholder="Example: Cascais"
                      value={location}
                      onChange={(event) => {
                        setLocation(event.target.value);
                        setManualMarketPrice(null);
                      }}
                      className={inputClass}
                    />
                    <MapPin className="shrink-0 text-[#6B7280]" size={18} />
                  </div>

                  {loadingMarketPrice && manualMarketPrice === null && (
                    <p className="mt-2 text-[13px] text-[#6B7280]">
                      Loading INE sales references...
                    </p>
                  )}

                  {ineReference && (
                    <p className="mt-2 text-[13px] text-[#2E7D32]">
                      INE median sale price:{" "}
                      <strong>{formatEuro(candidatePrice)}/m²</strong>
                      {" · "}
                      {ineReference.source_area} ({ineReference.geographic_level})
                      {" · "}
                      {ineReference.source_period}, rolling 12 months
                      {" · "}
                      <a
                        href={ineReference.source_url}
                        target="_blank"
                        rel="noreferrer"
                        className="underline"
                      >
                        Source
                      </a>
                    </p>
                  )}

                  {location.trim() &&
                    size > 0 &&
                    !loadingMarketPrice &&
                    manualMarketPrice === null &&
                    !ineReference && (
                      <p className="mt-2 text-[13px] text-[#B45309]">
                        {marketDataError
                          ? "Unable to load the INE sales reference file."
                          : "No INE sales reference is available for this location."}
                        {" You can enter a reference value manually."}
                      </p>
                    )}
                </div>

                <div>
                  <InputLabel htmlFor="price-checker-asking">
                    Asking price
                  </InputLabel>
                  <NumberInput
                    id="price-checker-asking"
                    placeholder="Example: 595000"
                    value={askingPrice}
                    onChange={setAskingPrice}
                  />
                </div>

                <div>
                  <InputLabel htmlFor="price-checker-market">
                    Estimated market value
                  </InputLabel>
                  <NumberInput
                    id="price-checker-market"
                    placeholder="Example: 545000"
                    value={marketPrice}
                    onChange={setManualMarketPrice}
                  />
                  {manualMarketPrice !== null && (
                    <div className="mt-2 flex flex-wrap items-center gap-2 text-[13px] text-[#6B7280]">
                      <span>Manual reference</span>
                      <button
                        type="button"
                        onClick={() => setManualMarketPrice(null)}
                        className="font-medium text-[#1B365D] underline"
                      >
                        Use INE reference
                      </button>
                    </div>
                  )}
                </div>

                <div className="md:col-span-2">
                  <InputLabel htmlFor="price-checker-size">
                    Property size (m²)
                  </InputLabel>
                  <div className="flex items-center gap-3">
                    <NumberInput
                      id="price-checker-size"
                      placeholder="Example: 120"
                      value={sizeInput}
                      onChange={(value) => {
                        setSizeInput(value);
                        setManualMarketPrice(null);
                      }}
                    />
                    <Ruler className="shrink-0 text-[#6B7280]" size={18} />
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={handleCreateBuyerRequest}
                disabled={savingRequest}
                className={`mt-6 w-full ${primaryButtonClass}`}
              >
                <Search size={17} />
                {savingRequest ? "Creating request..." : "Create Buyer Request"}
              </button>

              <div className="mt-6 rounded-[18px] border border-[#E9ECEF] bg-[#F8F9FA] p-4">
                <div className="flex items-start gap-3">
                  <FileText className="mt-0.5 h-5 w-5 shrink-0 text-[#1976D2]" />
                  <div>
                    <p className="text-[14px] font-semibold text-[#0F2340]">
                      Smart URL
                    </p>
                    <p className="mt-1 text-[13px] leading-6 text-[#4B5563]">
                      The URL updates automatically so you can reload or share
                      the comparison.
                    </p>
                  </div>
                </div>
              </div>
            </SectionCard>

            <div className="space-y-8">
              <SectionCard className="p-7 md:p-8">
                <p className="text-[13px] font-semibold uppercase tracking-[0.08em] text-[#1B365D]">
                  Comparison
                </p>
                <h2 className="mt-3 text-[28px] font-bold leading-[1.15] tracking-[-0.03em] text-[#0F2340]">
                  Price comparison summary
                </h2>

                <div className="mt-6 grid gap-4 sm:grid-cols-2">
                  <div className="rounded-[18px] border border-[#E9ECEF] bg-[#F8F9FA] p-5">
                    <div className="mb-2 text-[13px] text-[#6B7280]">
                      Asking price / m²
                    </div>
                    <div className="text-[24px] font-semibold text-[#0F2340]">
                      {asking > 0 && size > 0
                        ? `${formatEuro(asking / size)}/m²`
                        : "—"}
                    </div>
                  </div>

                  <div className="rounded-[18px] border border-[#E9ECEF] bg-[#F8F9FA] p-5">
                    <div className="mb-2 text-[13px] text-[#6B7280]">
                      Market reference / m²
                    </div>
                    <div className="text-[24px] font-semibold text-[#0F2340]">
                      {market > 0 && size > 0
                        ? `${formatEuro(market / size)}/m²`
                        : "—"}
                    </div>
                  </div>
                </div>

                <div className="mt-6 space-y-3 rounded-[20px] border border-[#E5E7EB] bg-[#FCFCFD] p-5">
                  <ResultRow
                    label="Location"
                    value={location || "Not provided"}
                  />
                  <ResultRow
                    label="Asking price"
                    value={asking > 0 ? formatEuro(asking) : "—"}
                  />
                  <ResultRow
                    label="Estimated market value"
                    value={market > 0 ? formatEuro(market) : "—"}
                  />
                  <ResultRow label="Difference" value={differenceText} />
                  <div className="h-px bg-[#E9ECEF]" />
                  <ResultRow
                    label="Verdict"
                    value={canCompare ? verdict.title : "—"}
                    strong
                  />
                </div>

                <div className="mt-5 rounded-[16px] border border-[#FEF3C7] bg-[#FFFBEB] p-4">
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B45309]" />
                    <p className="text-[14px] leading-6 text-[#92400E]">
                      The area-level reference does not account for the
                      property's condition or individual features. A property
                      valuer can review the price through a Buyer Request.
                    </p>
                  </div>
                </div>
              </SectionCard>

              <div className="rounded-[28px] bg-gradient-to-br from-[#1976D2] via-[#1565C0] to-[#0D47A1] p-8 text-white shadow-[0_14px_40px_rgba(15,35,64,0.20)] md:p-10">
                <h3 className="text-[30px] font-bold tracking-[-0.03em]">
                  Want a deeper analysis?
                </h3>
                <p className="mt-4 max-w-[760px] text-[16px] leading-8 text-white/85">
                  Continue with Property Valuation or check your purchase budget.
                </p>
                <div className="mt-6 flex flex-wrap gap-4">
                  <Link
                    href="/tools/property-valuation"
                    className="rounded-[16px] bg-white px-6 py-3.5 text-[15px] font-semibold text-[#1976D2] transition hover:bg-[#F3F4F6]"
                  >
                    Property Valuation
                  </Link>
                  <Link
                    href="/tools/affordability-calculator"
                    className="inline-flex items-center gap-2 rounded-[16px] bg-[#C9A227] px-6 py-3.5 text-[15px] font-semibold text-white transition hover:bg-[#D9AF2C]"
                  >
                    Check Affordability
                    <ArrowRight size={16} />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        </section>
      </main>

      <Footer />
    </>
  );
}

export default function PriceCheckerPage() {
  return (
    <Suspense
      fallback={
        <>
          <Navbar />
          <main className="flex min-h-[80vh] items-center justify-center bg-[#F8F9FA]">
            <p className="text-lg font-medium text-[#1B365D]">
              Loading price checker...
            </p>
          </main>
          <Footer />
        </>
      }
    >
      <PriceCheckerPageContent />
    </Suspense>
  );
}