# Services utilisés par YELOO+

État au 7 décembre 2026, relevé dans la configuration du projet (`render.yaml`, `netlify.toml`, `docker-compose*.yml`, `backend/.env`, `frontend/.env.local`, `next.config.mjs`). Aucun mot de passe ni clé n'est recopié ici.

## En production

| Rôle | Service | Site | Où c'est configuré |
|---|---|---|---|
| Contrôle de version | GitHub (dépôt `CharlesADC45/Yeloo`) | github.com | branches `main`, `YelooDev` |
| Hébergement de l'interface (PWA) | Vercel (déploiement « YelooDev - yeloo-web ») | vercel.com | lié au dépôt GitHub |
| Hébergement de l'interface (ancien / secours) | Netlify | netlify.com | `netlify.toml` |
| Hébergement de l'API (FastAPI, Docker) | Render, offre gratuite | render.com | `render.yaml` (service `yeloo-api`) |
| Base de données PostgreSQL | Neon (serveur us-east-1) | neon.tech | `DATABASE_URL` dans `backend/.env` |
| Stockage des photos, vidéos, 360°, pièces jointes | Cloudflare R2 (compatible S3, via le client MinIO) | cloudflare.com | `MINIO_*` dans `backend/.env` |
| Paiement des visites | Wave Business (Checkout + webhook) | business.wave.com | `WAVE_*` dans `backend/.env` |
| Carte | OpenStreetMap (fond de carte) + Esri ArcGIS (vue satellite) | openstreetmap.org · arcgis.com | `components/LeafletMap.tsx` |
| Nom du quartier à partir de la position | Nominatim (OpenStreetMap) | nominatim.org | `components/TopBar.tsx` |
| Police Poppins | Google Fonts (intégrée au build par Next.js) | fonts.google.com | `app/layout.tsx` |
| Notifications push | Web Push (VAPID) via les services push des navigateurs | — | `VAPID_*` dans `backend/.env` |
| Photos de démonstration | Pexels | pexels.com | `backend/app/db/seed_demo.py` |
| Panorama 360° de démonstration | Pannellum | pannellum.org | `backend/app/db/seed_demo.py` |

## Suivi et trafic

| Rôle | Service | Remarque |
|---|---|---|
| Métriques de l'API | Prometheus + Grafana | Prévus en local (`docker-compose.observability.yml`, dossier `monitoring/`), pas encore en production |
| Trafic du site | — | **Aucun outil d'audience installé** (pas de Google Analytics, Vercel Analytics, Plausible…). À choisir. |
| Journaux et santé de l'API | Tableau de bord Render | Route `/health` surveillée par Render |

## Développement local

| Outil | Rôle |
|---|---|
| Docker / Docker Compose | PostgreSQL 15, MinIO et Portainer en local (`docker-compose.yml`) |
| Portainer | Interface de gestion des conteneurs |
| Alembic | Migrations de la base de données |

## Outils de l'équipe (hors code)

Cursor, Claude, ChatGPT, Figma, Magic Pattern (cités dans le cahier des charges v1).

## Points à vérifier

- **Deux hébergeurs d'interface** (Vercel et Netlify) : garder un seul pour éviter deux versions en ligne.
- **API sur l'offre gratuite de Render** : elle se met en veille sans trafic et le premier appel est lent. Prévoir une offre payante avant le lancement.
- **Base Neon aux États-Unis** et stockage Cloudflare : à signaler à l'avocat (transfert de données hors de Côte d'Ivoire, ARTCI).
- `next.config.mjs` autorise encore les images de `a0.muscache.com` (le CDN d'Airbnb), qui n'est plus utilisé : à retirer.
