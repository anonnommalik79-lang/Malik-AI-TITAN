import type { ScatterTable } from "./scatter-table";
import type { RetailOffer } from "../live-intelligence/retail-evidence";

export type SearchResult = {
  title: string;
  url: string;
  domain: string;
  snippet?: string;
  publishedAt?: string;
  updatedAt?: string;
  checkedAt?: string;
  readAt?: string;
  score?: number;
  provider?: string;
};

export type FetchedSource = {
  title: string;
  url: string;
  domain: string;
  text: string;
  reader?: string;
  updatedAt?: string;
  checkedAt?: string;
  readAt?: string;
  snippet?: string;
  publishedAt?: string;
  provider?: string;
  /** The page's own preview picture (og:image / twitter:image), https only. */
  image?: string;
  retailOffer?: RetailOffer;
  scatterTable?: ScatterTable;
};

export type ResearchFinal = {
  answer: string;
  sources: SearchResult[];
  webSourceCount: number;
  cached: boolean;
  tookMs: number;
};
