import { TRANSLATIONS } from "../../../contracts/cms/index.js";
import type { CmsRecord } from "../types.js";
import type { SeedCollections } from "./types.js";

/** French for a few records, so the demo shows translated, part-translated and untranslated content side by side. */
const french: Record<string, Record<string, Record<string, string>>> = {
  "site-settings": {
    "site-settings-main": {
      defaultMetaDescription: "Un site Astro statique, avec un CMS privé et une API en option. Achetez les pièces dont vous avez besoin, ou l’ensemble complet."
    }
  },
  "page-settings": {
    "page-settings-home": {
      metaTitle: "Le modèle Astro + CMS qui se vend tout seul",
      metaDescription: "Un site Astro statique, un CMS React privé et une API typée : la base de nos sites clients, à reprendre en entier ou pièce par pièce.",
      ogTitle: "Three Acts · Le modèle Astro + CMS qui se vend tout seul"
    },
    "page-settings-about": {
      metaTitle: "Pourquoi nous avons créé Three Acts",
      metaDescription: "Three Acts est né du code que nous réécrivions pour chaque client. C’est désormais un modèle : statique, avec un CMS en option, et typé de bout en bout."
    }
  },
  faqs: {
    "faq-what-is-three-acts": {
      question: "Qu’est-ce que Three Acts ?",
      answer: "Three Acts est une base réutilisable pour les sites de vos clients : un site public statique, auquel vous pouvez ajouter un CMS privé, une API, des comptes et des paiements."
    },
    "faq-who-is-it-for": {
      question: "À qui s’adresse Three Acts ?",
      answer: "Aux agences et aux indépendants qui reconstruisent la même base pour chaque client : un site vitrine, un blog, une petite boutique, un formulaire de contact et un espace membre."
    },
    "faq-payment-methods": {
      question: "Quels moyens de paiement acceptez-vous ?",
      answer: "Les moyens de paiement disponibles pour votre commande s’affichent avant le paiement."
    }
  },
  articles: {
    "article-wireframe-design-system": {
      title: "Construire le système de design filaire : jetons, primitives et API",
      excerpt: "Une base volontairement simple et accessible, que chaque projet habille avec ses propres jetons."
    }
  }
};

export function withFrench(seed: SeedCollections): SeedCollections {
  const translate = (collectionId: string, record: CmsRecord): CmsRecord => {
    const values = french[collectionId]?.[record.id];
    if (!values) return record;
    const added = { [TRANSLATIONS]: JSON.stringify({ fr: values }) };
    return { ...record, values: { ...record.values, ...added }, liveValues: record.liveValues && { ...record.liveValues, ...added } };
  };
  return Object.fromEntries(Object.entries(seed).map(([id, records]) => [id, records.map((record) => translate(id, record))]));
}
