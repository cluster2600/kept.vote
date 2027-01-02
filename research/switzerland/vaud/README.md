# Politiciens vaudois — métiers, conseils d'administration, immobilier publié

Recherche démarrée le **2027-01-02** pour kept.vote. Périmètre choisi par
l'utilisateur : **tout** — Conseil d'État vaudois, Grand Conseil vaudois,
députation fédérale vaudoise (Conseil national + Conseil des États) et
exécutif lausannois (Municipalité).

Ce dossier est un **corpus de recherche**, pas une publication web : aucun
fichier de `data/` n'est généré à partir de ces notes sans relecture des
sources primaires (voir `docs/PROFILE_FORMAT.md`).

## Fichiers

| Fichier | Contenu |
| --- | --- |
| `VAUD_SYNTHESIS.md` | Synthèse rédigée (FR) : rosters, métiers, CA, immobilier, cadre légal |
| `vaud_federal_interests.json` | Intérêts déclarés fédéraux (21 personnes) extraits du corpus OpenParlData `research/switzerland/` |
| `vaud_gc_professions.json` | Professions des membres actuels du Grand Conseil extraites des pages membres officielles vd.ch (voir synthèse pour la méthode) |
| `vaud_gc_registre_interets.json` | Registre des intérêts des députés GC (liens PDF signés vd.ch + texte extrait), quand disponible |

## Règles de preuve

- **Métier** : ligne officielle (parlament.ch / vd.ch / lausanne.ch) citée
  telle quelle. Un titre de presse ou un miroir est signalé comme tel.
- **Conseil d'administration** : seuls les mandats déclarés dans un registre
  officiel (LParl art. 11 fédéral, LGC art. 8-9 vaudois), publiés par
  l'institution, ou une publication SHAB/FOSC identifiant la personne avec
  des corroborants (commune, profession, parti). Les homonymes sont exclus
  explicitement, jamais fusionnés.
- **Immobilier** : il n'existe **aucun registre foncier public cherchable
  par nom de personne** en Suisse (voir synthèse §5). On ne consigne que des
  biens ou rôles immobiliers **précis et publiés** (presse établie, source
  officielle, société du registre du commerce). « Aucun bien précis publié
  trouvé » signifie exactement cela — ce n'est **pas** une preuve de
  non-propriété. Aucune adresse de rue n'est consignée (commune + type).
- Un mandat dans une société à but immobilier prouve un **rôle**, pas la
  propriété personnelle d'un immeuble.
- Dates : tout est daté « au 2027-01-02 » ; les mandats terminés sont
  distingués des mandats actuels quand la source le permet.

## Sources primaires utilisées

- vd.ch — Conseil d'État, Grand Conseil (liste alphabétique, pages membres,
  fichier Excel des élections 2022), rapports de gestion Lausanne.
- parlament.ch / ws.parlament.ch (OData) — professions et liens d'intérêts
  des parlementaires fédéraux.
- lausanne.ch — Municipalité 2026-2031, biographies, rapports de gestion.
- Fedlex (CC art. 970, ORF RS 211.432.1, CO art. 936), OFJ, État de Vaud
  (registre foncier / Intercapi), Zefix/SHAB.
- Corpus existant `research/switzerland/` (persons.jsonl, interests.jsonl,
  snapshot 2026-10-22) pour les intérêts fédéraux déclarés.
