/**
 * AURIVON ATELIER - DOMAIN TYPES
 * Strict typing for horology management, customer relations, parts inventory, and marketing.
 */

export interface Customer {
  id: number;
  jmeno: string;
  email: string | null;
  telefon: string | null;
  ig_handle: string | null;
  poznamka: string | null;
}

export interface WatchPhoto {
  id: number;
  zakazka_id: number;
  url_cesta: string;
  typ: 'titulni' | 'cifernik' | 'strojek' | 'dynko' | 'detail' | string | null;
  orderIndex: number;
  nahrazeno_kdy: string | Date;
}

export interface Part {
  id: number;
  nazev: string;
  kategorie: string | null;
  lokace: string | null;
  kompatibilita: string | null;
  skladem: number;
  min_limit: number;
  nakupni_cena: number | null;
  prodejni_cena: number | null;
}

export interface OrderPartAssignment {
  id: number;
  zakazka_id: number;
  dil_id: number;
  mnozstvi: number;
  cena_kus_zapoctena: number | null;
  dil?: Part;
}

export interface TimegrapherMeasurement {
  d: string; // Rate deviation in s/d (e.g., "+2.4")
  a: string; // Amplitude in degrees (e.g., "285")
  b: string; // Beat error in ms (e.g., "0.2")
}

export type TimegrapherPositions = 'DU' | 'DD' | 'CL' | 'CR' | 'CU' | 'CD';

export type TimegrapherRecord = Record<TimegrapherPositions, TimegrapherMeasurement>;

export interface OrderAudit {
  vlasecnice: boolean;
  vrypy: boolean;
  cifernik: boolean;
  sklo: boolean;
  lumi: boolean;
  jine?: string | null;
}

export interface OrderAccessories {
  tah: boolean;
  kuze: boolean;
  pryz: boolean;
  spona: boolean;
  box: boolean;
  papiry: boolean;
  nic?: boolean;
  jine?: string | null;
}

export type OrderStatus = 
  | 'Přijato'
  | 'Diagnostika'
  | 'Opravuje se'
  | 'Seřizování'
  | 'Hotovo'
  | 'Na prodej'
  | 'Prodano'
  | 'Předáno'
  | 'Predano'
  | 'Odevzdáno'
  | 'Odevzdano';

export interface Order {
  id: number;
  typ_zakazky: 'Oprava' | 'Prodej' | string;
  znacka: string;
  model: string | null;
  stav: OrderStatus | string;
  diagnostika: string | null;
  cena_odhad: number | null;
  prodano_kurz?: number | null;
  prijato_kdy: string | Date;
  deadline: string | Date | null;
  dokonceno_kdy: string | Date | null;
  
  // Horological specifications
  kalibr: string | null;
  material_pouzdra: string | null;
  serial_number: string | null;
  chybejici_dily: string | null;

  // Audit & Accessories
  audit_vlasecnice: boolean;
  audit_vrypy: boolean;
  audit_cifernik: boolean;
  audit_sklo: boolean;
  audit_lumi: boolean;
  audit_jine: string | null;

  prisl_tah: boolean;
  prisl_kuze: boolean;
  prisl_pryz: boolean;
  prisl_spona: boolean;
  prisl_box: boolean;
  prisl_papiry: boolean;
  prisl_nic: boolean;
  prisl_jine: string | null;

  // Timegrapher data
  timegrapher_in: string | null;
  timegrapher_out: string | null;

  // Financials
  cena_prace: number | null;
  naklady_ostatni: number | null;

  // E-commerce
  eshop_publikovano: boolean;
  eshop_publikovano_kdy: string | Date | null;
  eshop_vybrane: boolean;
  eshop_popis_cs: string | null;
  eshop_popis_en: string | null;
  eshop_cifernik_cs: string | null;
  eshop_cifernik_en: string | null;
  eshop_velikost: string | null;
  eshop_kondice_cs: string | null;
  eshop_kondice_en: string | null;

  // AI & Social
  aiListingText: string | null;
  listingStatus: string;
  trackingToken: string | null;
  trackBase?: string | null;
  ebayItemId?: string | null;
  instagramUrl?: string | null;

  // Relations
  zakaznik_id: number;
  zakaznik?: Customer;
  fotky?: WatchPhoto[];
  dily?: OrderPartAssignment[];
}

export interface MarketingAsset {
  id: number;
  zakazka_id: number;
  typ: 'REEL' | 'CAROUSEL' | 'STORY' | string;
  video_url: string | null;
  cover_url: string | null;
  caption_cs: string | null;
  caption_en: string | null;
  hashtags: string | null;
  stav: 'GENERATED' | 'SCHEDULED' | 'PUBLISHED' | 'FAILED' | string;
  scheduled_at: string | Date | null;
  published_at: string | Date | null;
  zakazka?: {
    id: number;
    znacka: string;
    model: string | null;
    stav: string;
    trackingToken?: string | null;
  };
}
