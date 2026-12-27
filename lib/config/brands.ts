export type SupportedLanguage = "en" | "hinglish" | "hi" | "ta";

export type BrandAction =
  | "reattempt"
  | "address_update"
  | "prepaid"
  | "rto"
  | "opt_out";

export interface BrandConfig {
  brandName: string;
  tone: "warm" | "crisp" | "formal";
  allowedActions: BrandAction[];
  languages: SupportedLanguage[];
  allowPrepaid: boolean;
  allowAddressUpdate: boolean;
  allowReattempt: boolean;
}

export const DEFAULT_BRAND_CONFIG: BrandConfig = {
  brandName: "Default",
  tone: "warm",
  allowedActions: ["reattempt", "address_update", "prepaid", "rto", "opt_out"],
  languages: ["en", "hinglish", "hi", "ta"],
  allowPrepaid: true,
  allowAddressUpdate: true,
  allowReattempt: true,
};

export const BRAND_OVERRIDES: Record<string, Partial<BrandConfig>> = {
  "Lenskart Lite": {
    tone: "crisp",
  },
  Wakefit: {
    tone: "warm",
  },
  boAt: {
    tone: "crisp",
  },
  Plum: {
    tone: "warm",
  },
  "Sugar Cosmetics": {
    tone: "warm",
  },
  Mamaearth: {
    tone: "warm",
  },
  Bewakoof: {
    tone: "crisp",
  },
  Snitch: {
    tone: "crisp",
  },
};

export function getBrandConfig(brandName?: string | null): BrandConfig {
  if (!brandName) return DEFAULT_BRAND_CONFIG;
  const override = BRAND_OVERRIDES[brandName];
  if (!override) {
    return { ...DEFAULT_BRAND_CONFIG, brandName };
  }
  return {
    ...DEFAULT_BRAND_CONFIG,
    ...override,
    brandName,
  };
}

export function isActionAllowedForBrand(
  brandName: string | null | undefined,
  action: BrandAction
): boolean {
  const cfg = getBrandConfig(brandName);
  if (!cfg.allowedActions.includes(action)) return false;
  if (action === "prepaid" && !cfg.allowPrepaid) return false;
  if (action === "address_update" && !cfg.allowAddressUpdate) return false;
  if (action === "reattempt" && !cfg.allowReattempt) return false;
  return true;
}
