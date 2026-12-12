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
  /** Flip koupený přes Watch Radar (GET detailu). */
  radar?: { id: number; zdroj: string; url: string | null; nazev: string; odhad_prodej_nizky: number | null; odhad_prodej_stred: number | null; odhad_prodej_vysoky: number | null; zisk_nizky: number | null } | null;
  ebayItemId?: string | null;
  instagramUrl?: string | null;

  // Relations
  zakaznik_id: number;
  zakaznik?: Customer;
  fotky?: WatchPhoto[];
  dily?: OrderPartAssignment[];
}
