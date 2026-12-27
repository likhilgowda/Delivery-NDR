export interface TmsCustomer {
  name?: string | null;
  phone?: string | null;
  preferred_language?: string | null;
}

export interface TmsAddress {
  line1?: string | null;
  landmark?: string | null;
  city?: string | null;
  pincode?: string | null;
}

export interface TmsItem {
  sku?: string;
  name?: string;
  qty?: number;
}

export interface TmsNdrEvent {
  ndr_id: string;
  awb: string;
  brand?: string | null;
  reason_code: string;
  courier_remark?: string | null;
  attempt_no?: number;
  attempted_at?: string;
  payment_mode?: string;
  cod_amount?: number | null;
  status?: string;
  customer?: TmsCustomer;
  address?: TmsAddress;
  items?: TmsItem[];
}

export interface TmsNdrListResponse {
  data: TmsNdrEvent[];
  page: number;
  per_page: number;
  total?: number;
  next_page: number | null;
}

export interface TmsTimelineItem {
  at: string;
  event: string;
  detail?: unknown;
}

export interface TmsShipmentResponse {
  awb: string;
  brand?: string | null;
  status: string;
  reason_code?: string;
  payment_mode?: string;
  cod_amount?: number | null;
  address?: TmsAddress;
  next_attempt?: {
    date?: string;
    slot?: string;
    note?: string;
  } | null;
  opted_out?: boolean;
  timeline?: TmsTimelineItem[];
}

export interface TmsReattemptPayload {
  date: string;
  slot: "morning" | "afternoon" | "evening";
  note?: string;
}

export interface TmsAddressPayload {
  line1: string;
  landmark?: string;
  city: string;
  pincode: string;
}

export interface TmsPaymentModePayload {
  mode: "prepaid";
}

export interface TmsRtoPayload {
  reason: string;
}

export interface TmsPincodeResponse {
  pincode: string;
  valid?: boolean;
  serviceable: boolean;
  city?: string;
  state?: string;
}

export interface TmsSandboxTenantResponse {
  tenant_id: string;
  api_key: string;
  ndr_events?: number;
}

export interface TmsSandboxNdrPayload {
  reason_code: string;
  language?: string;
  customer_name?: string;
}

export interface TmsWriteResult {
  ok: boolean;
  status: number;
  data: Record<string, unknown>;
}
