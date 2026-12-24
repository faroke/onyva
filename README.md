# On y va

https://faroke.github.io/onyva/

PWA personnelle : je dis où je vais, je vois tous les trains, métros et bus à venir, dans l'ordre, avec le temps réel.

Aucune dépendance, aucune étape de construction, aucun serveur : des fichiers statiques qui appellent
l'API publique [Transitous](https://transitous.org/api/).

- `npm run dev` : l'app sur http://127.0.0.1:4180
- `npm test` : tests de la logique (`lib.js`)

| Fichier | Rôle |
|---|---|
| `lib.js` | dates à l'heure de Paris, tri et simplification des trajets |
| `api.js` | recherche de lieux et de trajets |
| `store.js` | favoris, trajets récents, horaires gardés hors connexion (sur l'appareil) |
| `app.js` | état et affichage |
| `sw.js` | ouverture hors connexion |

## Règles d'affichage

- Un trajet avec une correspondance de plus n'est montré que s'il fait gagner au moins 5 minutes.
- Les infos trafic ne s'affichent que si elles s'appliquent à l'heure du trajet.

## Conditions de Transitous

Projet open source et non commercial, moins de 720 recherches par jour, lien visible vers les sources et moyen de
contact sur le site publié. La position du téléphone est envoyée à Transitous quand on part de « Ma position ».
