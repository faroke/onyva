# On y va

https://faroke.github.io/onyva/

PWA personnelle : je dis où je vais, je vois tous les trains, métros et bus à venir, dans l'ordre, avec le temps réel.

TypeScript et Vite, sans serveur : le site appelle l'API publique [Transitous](https://transitous.org/api/) pour les
horaires et [OpenFreeMap](https://openfreemap.org/) pour le fond de carte, dessiné par MapLibre.

- `npm run dev` : l'app sur http://localhost:4180
- `npm test` : tests de la logique
- `npm run lines` : fiches des lignes (`public/lines/`), tirées des horaires officiels, à lancer une fois avant `dev`
- `npm run build` : vérification des types et construction dans `dist/`

Un push sur `main` met le site en ligne (`.github/workflows/deploy.yml`), si les tests passent. Il se relance
chaque lundi pour mettre à jour les fiches des lignes.

| Dans `src/` | Rôle |
|---|---|
| `lib.ts` | dates à l'heure de Paris, tri et simplification des trajets |
| `geo.ts` | tracé des trajets et arrêts pour la carte |
| `api.ts` | recherche de lieux et de trajets |
| `idfm.ts` | liste et tracés des lignes (données ouvertes d'Île-de-France Mobilités) |
| `sections.ts` | gares d'une ligne dans l'ordre, tronc principal puis branches, d'après les trajets réels |
| `traffic.ts`, `traffic-view.ts` | état du trafic, d'après les messages d'Île-de-France Mobilités relayés par Transitous |
| `drop.ts`, `drop-view.ts` | « Où me déposer ? » : les gares près de la route d'un conducteur |
| `store.ts` | favoris, trajets récents, horaires gardés hors connexion (sur l'appareil) |
| `app.ts`, `card.ts` | état et affichage |
| `map-dialog.ts`, `map.ts` | carte, chargée seulement à son ouverture |
| `sw.ts` | ouverture hors connexion |

## Règles d'affichage

- Un trajet avec une correspondance de plus n'est montré que s'il fait gagner au moins 5 minutes de trajet ou de marche.
- Le trajet entièrement à pied s'affiche en tête, avec sa carte, s'il dure moins d'une heure.
- Sous un trajet, « Aussi possible » liste les autres bus, métros ou trains qui attrapent la même correspondance.
- Les horaires « Maintenant » se mettent à jour chaque minute tant que l'app est à l'écran.
- L'état du trafic interroge les quelques gares qui voient passer toutes les lignes (`public/lines/hubs.json`), au plus
  toutes les 10 minutes et seulement quand sa vue est ouverte. « Perturbé » se déduit des mots du message, car l'API donne le même effet à tous.
- « Où me déposer ? » compare les gares à moins de 3 km de la route et de 10 minutes de détour. Une gare n'est montrée que
  si elle fait gagner 3 minutes sur le trajet sans voiture, et si elle fait mieux que les autres : arrivée plus tôt,
  détour plus court, ou marge qui vaut le temps perdu. Il faut au moins 5 minutes entre la dépose et le départ, car les temps de voiture ignorent les bouchons.
  Le détour est calculé aussi vers l'arrêt de bus voisin, pour ne pas « déposer » sur l'autoroute qui longe la gare.
- L'app rouvre sur l'écran quitté depuis moins de 2 heures, car le téléphone arrête les apps en arrière-plan.
- Les infos trafic ne s'affichent que si elles s'appliquent à l'heure du trajet.

## Conditions de Transitous

Projet open source et non commercial, moins de 720 recherches par jour, lien visible vers les sources et moyen de
contact sur le site publié. La position du téléphone est envoyée à Transitous quand on part de « Ma position ».
