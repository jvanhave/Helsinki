export type Role = "owner" | "admin" | "tech";
export type JobStatus = "open" | "completed" | "invoiced";
export type UnitType = "truck" | "trailer" | "reefer" | "other";
export type CheckStatus = "unchecked" | "pass" | "fail" | "na";

export interface Shop {
  id: string;
  name: string;
  phone: string;
  email: string;
  address: string;
  default_labor_rate: number;
  parts_markup_pct: number;
  shop_supplies_pct: number;
  shop_supplies_cap: number | null;
  tax_rate_pct: number;
  tax_parts: boolean;
  tax_labor: boolean;
  auto_file_days: number;
  signature_default: boolean;
}

export interface Membership {
  shop_id: string;
  user_id: string;
  role: Role;
  display_name: string;
  active: boolean;
}

export interface ServicePreset {
  id: string;
  shop_id: string;
  label: string;
  detail: string;
  default_hours: number;
  invoice_text: string;
  sort: number;
  archived: boolean;
}

export interface Customer {
  id: string;
  shop_id: string;
  name: string;
  phone: string;
  email: string;
  notes: string;
  labor_rate: number | null;
  deleted_at: string | null;
}

export interface Vehicle {
  id: string;
  shop_id: string;
  customer_id: string | null;
  unit_number: string;
  unit_type: UnitType;
  vin: string;
  year: string;
  make: string;
  model: string;
  last_mileage: string;
  dot_inspected_on: string | null;
  deleted_at: string | null;
}

/** Pricing frozen onto a job when it is created, so later settings changes never alter it. */
export interface PricingSnapshot {
  laborRate: number;
  partsMarkupPct: number;
  suppliesPct: number;
  suppliesCap: number | null;
  taxRatePct: number;
  taxParts: boolean;
  taxLabor: boolean;
}

export interface Complaint {
  id: string;
  text: string;
  cause: string;
  correction: string;
}

export interface LaborLine {
  id: string;
  /** complaint id, service preset id, or null for general labor */
  refId: string | null;
  kind: "complaint" | "service" | "general";
  description: string;
  invoiceText?: string;
  hours: number;
  tech: string;
}

export interface Part {
  id: string;
  name: string;
  partNumber: string;
  qty: number;
  costEach: number;
  complaintId: string | null;
}

export interface CheckItem {
  id: string;
  label: string;
  status: CheckStatus;
  note: string;
}

export interface JobData {
  customerName: string;
  unit: {
    unitNumber: string;
    trailerUnitNumber: string;
    unitType: UnitType;
    vin: string;
    year: string;
    make: string;
    model: string;
    mileage: string;
  };
  driver: { name: string; phone: string };
  location: string;
  referenceNumber: string;
  complaints: Complaint[];
  labor: LaborLine[];
  parts: Part[];
  checklist: CheckItem[];
  recommendations: string;
  notes: string;
  signature: { required: boolean; path: string; signerName: string; signedAt: string };
  pricing: PricingSnapshot;
  timer: { startedAt: string | null; seconds: number };
}

export interface Job {
  id: string;
  shop_id: string;
  number: number | null;
  status: JobStatus;
  customer_id: string | null;
  vehicle_id: string | null;
  data: JobData;
  version: number;
  invoice_number: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
  invoiced_at: string | null;
  deleted_at: string | null;
}

export interface JobPhoto {
  id: string;
  shop_id: string;
  job_id: string;
  storage_path: string;
  caption: string;
  kind: "photo" | "part_invoice" | "signature";
  ref_id: string | null;
  created_at: string;
  deleted_at: string | null;
}
