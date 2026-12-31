# TP n°1 : Redis et MongoDB

Sommaire : [Redis](#partie-1--redis) · [sample_mflix](#partie-2--mongodb-base-sample_mflix) · [lesfilms](#partie-3--mongodb-base-lesfilms)

## Partie 1 : Redis

### Où se situe Redis ?

| Famille | Une donnée est… | Exemple | Usage courant |
|---|---|---|---|
| **Clé-valeur** | une valeur retrouvée par sa clé | **Redis** | cache, sessions, compteurs |
| Documentaire | un document JSON | MongoDB, CouchDB | catalogues, contenus variés |
| Colonnes | une ligne aux colonnes regroupées par familles | Cassandra | gros volumes d'écritures |
| Graphe | un nœud ou une relation | Neo4j | réseaux sociaux, recommandation |

Redis garde ses données en mémoire vive. On le place souvent devant une base relationnelle : celle-ci conserve les données, et Redis sert les plus demandées.

```mermaid
flowchart LR
  A[Application] -->|1. lecture| R[(Redis, en RAM)]
  A -->|2. si la clé est absente| S[(Base relationnelle, sur disque)]
  A -->|3. copie du résultat| R
```

L'écart de vitesse justifie ce montage. Un accès à la mémoire vive prend de 10⁻⁸ à 10⁻⁷ s, contre environ 10⁻² s pour un disque mécanique, où il faut déplacer la tête de lecture. De plus, le disque se lit par blocs (souvent 4096 octets), même si l'on n'a besoin que de quelques octets.

### Installation

```bash
sudo apt install redis-server     # Ubuntu ; sur macOS : brew install redis
redis-server                      # terminal 1, si le service ne tourne pas déjà
redis-cli                         # terminal 2, se connecte à 127.0.0.1:6379
```

`redis-cli ping` doit répondre `PONG`. Sous Windows, on passe par WSL ou Docker. Les commandes ci-dessous sont dans `redis_videos.redis` ; attention, ce fichier commence par `FLUSHALL`, qui vide Redis. Elles ont été exécutées avec Redis 7.0.15.

### Vidéo 1 : clés, listes et ensembles

**Créer, lire, supprimer**

```
SET user:1234 "Samir"   -> OK
GET user:1234           -> "Samir"
DEL user:1234           -> 1
DEL user:12345          -> 0
```

`DEL` renvoie le nombre de clés supprimées : 0 signifie que la clé n'existait pas. Les deux-points dans `user:1234` sont une convention de nommage, sans effet pour Redis.

**Compter les visiteurs d'un site**

```
SET 1mars 0
INCR 1mars   (trois fois) -> 1, 2, 3
DECR 1mars                -> 2
```

Redis exécute les commandes une par une. Si deux visiteurs arrivent en même temps, les deux `INCR` se suivent et aucun n'est perdu.

**Durée de vie**

```
SET macle mavaleur
TTL macle          -> -1     (pas d'expiration)
EXPIRE macle 120   -> 1
TTL macle          -> 120    (puis décroît chaque seconde)
```

La vidéo indique que Redis supprime des clés quand la mémoire est pleine. Cela dépend de `maxmemory-policy` : avec la valeur par défaut, `noeviction`, Redis refuse les nouvelles écritures. Il faut choisir une politique comme `allkeys-lru` pour qu'il retire les clés les moins récemment utilisées.

**Listes**

```
RPUSH mesCours "BDA"            -> 1
RPUSH mesCours "Services Web"   -> 2
GET mesCours                    -> (error) WRONGTYPE
LRANGE mesCours 0 -1            -> BDA, Services Web
LRANGE mesCours 0 0             -> BDA
LPOP mesCours                   -> BDA
```

`GET` ne lit que les chaînes, d'où l'erreur. `L` désigne la gauche et `R` la droite ; l'indice -1 désigne le dernier élément. Une liste accepte les doublons : ajouter une deuxième fois « Services Web » fonctionne.

**Ensembles**

```
SADD utilisateurs "Marc"        -> 1
SADD utilisateurs "Marc"        -> 0   (déjà présent)
SMEMBERS utilisateurs           -> Samir, Marc, Ines, Augustin
SREM utilisateurs "Marc"        -> 1, puis 0 si on recommence
SUNION utilisateurs autresUtilisateurs
                                -> Samir, Philippe, Augustin, Ines, Antoine
```

Un ensemble n'a ni doublon ni ordre. On supprime donc un élément par sa valeur, car il n'a pas d'indice.

### Vidéo 2 : ensembles ordonnés et hachages

**Ensembles ordonnés.** Chaque membre porte un score, et Redis maintient le tri.

```
ZADD score4 19 "Augustin"   (puis 18 "Ines", 10 "Samir", 8 "Philippe")
ZRANGE score4 0 -1      -> Philippe, Samir, Ines, Augustin
ZRANGE score4 0 1       -> Philippe, Samir
ZREVRANGE score4 0 -1   -> Augustin, Ines, Samir, Philippe
ZRANK score4 "Augustin" -> 3
```

`ZRANK` compte à partir de 0 dans l'ordre croissant : Augustin est quatrième, donc au rang 3.

**Hachages.** Une clé contient plusieurs champs, comme un petit objet.

```
HSET user:11 username "youssef"
HSET user:11 age 31
HGETALL user:11
HMSET user:4 username "Augustin" age 5 email "augustin@gmail.fr"
HINCRBY user:4 age 4    -> 9
HVALS user:4            -> Augustin, 9, augustin@gmail.fr
```

Depuis Redis 4, `HSET` accepte plusieurs champs à la fois et `HMSET` est considéré comme obsolète. Deux hachages peuvent avoir des champs différents, puisqu'il n'y a pas de schéma. En revanche, Redis ne fait pas de jointure : c'est à l'application de relier les données.

### Vidéo 3 : Pub/Sub, bases et persistance

```mermaid
flowchart LR
  P[Client 2 : PUBLISH] --> C1([mescours])
  P --> C2([mesnotes])
  C1 --> A[Client 1 : SUBSCRIBE mescours user:1]
  C1 --> B[Client 3 : PSUBSCRIBE mes*]
  C2 --> B
```

| Commande | Clients atteints |
|---|---|
| `PUBLISH mescours "un nouveau cours sur MongoDB"` | 2 |
| `PUBLISH user:1 "Bonjour user 1"` | 1 |
| `PUBLISH mesnotes "une nouvelle note est arrivee"` | 1 (abonné au motif `mes*`) |
| `PUBLISH notes "test"` | 0 |

Le dernier message est perdu, car Redis ne conserve pas ce qui est publié.

**Bases.** Redis propose 16 bases par défaut, numérotées de 0 à 15. `SELECT 1` change de base ; `KEYS *` y renvoie alors une liste vide, puis les clés réapparaissent après `SELECT 0`. `KEYS *` parcourt toutes les clés et bloque le serveur pendant ce temps : sur une base importante, on utilise `SCAN`.

**Persistance.** Redis n'écrit pas chaque modification sur disque par défaut. J'ai écrit une clé, coupé le serveur avec `kill -9`, puis redémarré, avec les instantanés désactivés :

| Configuration | Clé après redémarrage |
|---|---|
| sans journal | perdue |
| `--appendonly yes --appendfsync always` | présente |

Il existe deux mécanismes : RDB prend un instantané de temps en temps, AOF journalise les écritures. Avec RDB seul, une panne fait perdre ce qui a été écrit depuis le dernier instantané.

## Partie 2 : MongoDB, base sample_mflix

MongoDB stocke des documents BSON (du JSON binaire) dans des collections, sans schéma imposé.

```bash
curl https://atlas-education.s3.amazonaws.com/sampledata.archive -o sampledata.archive
mongorestore --archive=sampledata.archive --port=27017
mongosh sample_mflix sample_mflix.js
```

`mongorestore` est nécessaire car l'archive est en BSON ; `mongoimport` lit du JSON, du CSV ou du TSV. Le script exécute les 19 requêtes et n'affiche que quelques documents par question.

> **À compléter avant le rendu :** coller la sortie sous chaque question.

### Filtrer et projeter

**1. Cinq films sortis depuis 2015**
```javascript
db.movies.find({ year: { $gte: 2015 } }).limit(5)
```
`$gte` signifie « supérieur ou égal ». Sans tri, ce sont cinq films quelconques parmi ceux qui conviennent.

Sortie : _à coller_

**2. Films du genre Comedy**
```javascript
db.movies.find({ genres: "Comedy" })
```
`genres` est un tableau. MongoDB retient le document si l'un des éléments vaut `"Comedy"`.

Sortie : _à coller_

**3. Films sortis entre 2000 et 2005**
```javascript
db.movies.find({ year: { $gte: 2000, $lte: 2005 } }, { title: 1, year: 1 })
```
Le second argument est la projection. `_id` s'affiche aussi, sauf si l'on ajoute `_id: 0`.

Sortie : _à coller_

**4. Films à la fois Drama et Romance**
```javascript
db.movies.find({ genres: { $all: ["Drama", "Romance"] } }, { title: 1, genres: 1 })
```
`$all` exige les deux valeurs. Avec `$in`, une seule suffirait.

Sortie : _à coller_

**5. Films sans champ `rated`**
```javascript
db.movies.find({ rated: { $exists: false } }, { title: 1 })
```
Sortie : _à coller_

### Agréger

Un pipeline enchaîne des étapes : la sortie de l'une est l'entrée de la suivante.

```mermaid
flowchart LR
  D[movies] --> U["$unwind : un document par élément du tableau"] --> G["$group : regroupe et calcule"] --> S["$sort : trie"] --> L["$limit"]
```

**6. Nombre de films par année**
```javascript
db.movies.aggregate([
  { $group: { _id: "$year", total: { $sum: 1 } } },
  { $sort: { _id: 1 } }
])
```
Équivalent SQL : `SELECT year, COUNT(*) ... GROUP BY year ORDER BY year`.

Sortie : _à coller_

**7. Note IMDb moyenne par genre**
```javascript
db.movies.aggregate([
  { $unwind: "$genres" },
  { $group: { _id: "$genres", moyenne: { $avg: "$imdb.rating" } } },
  { $sort: { moyenne: -1 } }
])
```
Un film à trois genres compte dans trois moyennes. `$avg` ignore les valeurs non numériques.

Sortie : _à coller_

**8. Nombre de films par pays**
```javascript
db.movies.aggregate([
  { $unwind: "$countries" },
  { $group: { _id: "$countries", total: { $sum: 1 } } },
  { $sort: { total: -1 } }
])
```
Sortie : _à coller_

**9. Les cinq réalisateurs les plus présents**
```javascript
db.movies.aggregate([
  { $unwind: "$directors" },
  { $group: { _id: "$directors", total: { $sum: 1 } } },
  { $sort: { total: -1 } },
  { $limit: 5 }
])
```
Dans l'énoncé, l'étape `$group` apparaît deux fois et il manque une virgule ; je l'ai corrigée.

Sortie : _à coller_

**10. Films triés par note IMDb**
```javascript
db.movies.aggregate([
  { $match: { "imdb.rating": { $type: "number" } } },
  { $sort: { "imdb.rating": -1 } },
  { $project: { title: 1, "imdb.rating": 1 } }
])
```
J'ai ajouté `$match`. Dans l'ordre de tri de MongoDB, une chaîne passe avant un nombre en tri décroissant : un film dont la note est une chaîne vide arriverait donc en tête.

Sortie : _à coller_

### Modifier

**11. Ajouter un champ**
```javascript
db.movies.updateOne({ title: "Jaws" }, { $set: { etat: "culte" } })
```
`$set` crée le champ s'il n'existe pas et ne touche pas aux autres.

Sortie : _à coller_

**12. Ajouter 100 votes**
```javascript
db.movies.updateOne({ title: "Inception" }, { $inc: { "imdb.votes": 100 } })
```
`$inc` est atomique sur un document. Chaque exécution ajoute 100 votes de plus.

Sortie : _à coller_

**13. Supprimer le champ `poster`**
```javascript
db.movies.updateMany({}, { $unset: { poster: "" } })
```
Le filtre vide vise toute la collection. Pour revenir en arrière, il faut restaurer l'archive.

Sortie : _à coller_

**14. Modifier le réalisateur**
```javascript
db.movies.updateOne({ title: "Titanic" }, { $set: { directors: ["James Cameron"] } })
```
`updateOne` modifie le premier document trouvé. Comme plusieurs films portent ce titre, il vaut mieux ajouter `year: 1997` au filtre. Le script affiche d'abord les films concernés.

Sortie : _à coller_

### Requêtes complexes et index

**15. Films les mieux notés par décennie**
```javascript
db.movies.aggregate([
  { $match: { "imdb.rating": { $type: "number" }, year: { $type: "number" } } },
  { $sort: { "imdb.rating": -1 } },
  { $group: {
      _id: { $subtract: ["$year", { $mod: ["$year", 10] }] },
      film: { $first: "$title" }, note: { $first: "$imdb.rating" } } },
  { $sort: { _id: 1 } }
])
```
`1994 - (1994 mod 10)` donne 1990. La requête de l'énoncé renvoie seulement la note maximale ; en triant avant le regroupement, `$first` donne aussi le titre. En cas d'égalité, un seul film est affiché.

Sortie : _à coller_

**16. Titres commençant par « Star »**
```javascript
db.movies.find({ title: /^Star/ }, { title: 1 })
```
`^` ancre la recherche au début du titre. La casse compte, et « Stardust » convient aussi.

Sortie : _à coller_

**17. Films avec plus de deux genres**
```javascript
db.movies.find({ $where: "this.genres.length > 2" }, { title: 1, genres: 1 })   // énoncé
db.movies.find({ "genres.2": { $exists: true } }, { title: 1, genres: 1 })      // variante du script
```
`$where` exécute du JavaScript sur chaque document et échoue si `genres` est absent. La variante teste l'existence d'un troisième élément (indice 2) ; elle est plus rapide et ne pose pas ce problème.

Sortie : _à coller_

**18. Films de Christopher Nolan**
```javascript
db.movies.find({ directors: "Christopher Nolan" }, { title: 1, year: 1, "imdb.rating": 1 })
```
Sortie : _à coller_

**19. Index sur `year`**
```javascript
db.movies.createIndex({ year: 1 })
```
Sans index, MongoDB lit toute la collection. Le script compare le nombre de documents examinés avant et après, pour les films de 1999.

Sortie : _à coller_

## Partie 3 : MongoDB, base lesfilms

```bash
mongoimport --db lesfilms --collection films films.json --jsonArray
mongosh lesfilms lesfilms.js
```

Résultats obtenus avec MongoDB 9.0.9. Pour abréger, `filtre` vaut `{ genre: "Action", country: "FR" }`.

**1. Vérifier l'import.** `db.films.countDocuments()` renvoie **278**.

**2. Structure d'un document.** `db.films.findOne()` :
```json
{ "_id": "movie:11", "title": "La Guerre des étoiles", "year": 1977, "genre": "Aventure",
  "summary": "...", "country": "US",
  "director": { "_id": "artist:1", "last_name": "Lucas", "first_name": "George", "birth_date": 1944 },
  "actors": [ { "last_name": "Hamill", "first_name": "Mark", "birth_date": 1951 } ],
  "grades": [ { "note": 93, "grade": "C" }, { "note": 68, "grade": "C" } ] }
```
(Tableaux raccourcis.) Les champs sont en anglais et la France est codée `FR`. MongoDB ne signale pas une erreur de nom : chercher `pays: "France"` renvoie simplement une liste vide.

**3. Films d'action.** `db.films.find({ genre: "Action" })`. Les cinq premiers sont Kill Bill : Volume 1, Gladiator, Minority Report, Terminator et Batman Begins.

**4. Nombre de films d'action.** `db.films.countDocuments({ genre: "Action" })` renvoie **36**.

**5. Films d'action français.** `db.films.find(filtre)` : L'Homme de Rio, Nikita, Les tontons flingueurs.

**6. Les mêmes, en 1963.** `db.films.find({ genre: "Action", country: "FR", year: 1963 })` : Les tontons flingueurs.

**7. Sans les grades.** `db.films.find(filtre, { grades: 0 })`. Les autres champs restent affichés.

**8. Sans les identifiants.** `db.films.find(filtre, { _id: 0 })`. `_id` est le seul champ que l'on peut exclure dans une projection qui en inclut d'autres.

**9. Titres et grades.** `db.films.find(filtre, { _id: 0, title: 1, grades: 1 })`

| Film | Notes (grades) |
|---|---|
| L'Homme de Rio | 4 (D), 30 (E), 34 (E), 28 (F) |
| Nikita | 88 (F), 36 (C), 74 (D), 62 (D) |
| Les tontons flingueurs | 35 (C), 48 (F), 64 (C), 42 (F) |

**10. Une note supérieure à 10**
```javascript
db.films.find({ genre: "Action", country: "FR", "grades.note": { $gt: 10 } }, { _id: 0, title: 1, "grades.note": 1 })
```
Les trois films sortent, y compris L'Homme de Rio qui a un 4 : il suffit qu'une note du tableau dépasse 10.

**11. Uniquement des notes supérieures à 10**
```javascript
db.films.find({ genre: "Action", country: "FR", "grades.note": { $not: { $lte: 10 } } }, { _id: 0, title: 1, "grades.note": 1 })
```
On demande qu'aucune note ne soit inférieure ou égale à 10. Il reste Nikita et Les tontons flingueurs. L'énoncé cite aussi le seuil 40 : avec cette valeur, aucun film ne convient, car chacun a au moins une note sous 40.

**12. Genres distincts.** `db.films.distinct("genre")` renvoie 22 valeurs, dont des doublons entre langues : Drama et Drame, Comedy et Comédie, War et Guerre.

**13. Grades distincts.** `db.films.distinct("grades.grade")` : A, B, C, D, E, F.

**14. Films avec artist:4, artist:18 ou artist:11**
```javascript
db.films.find({ "actors._id": { $in: ["artist:4", "artist:18", "artist:11"] } })
```
Aucun résultat : dans ce fichier, les acteurs n'ont pas d'identifiant, seul le réalisateur en a un. J'ai aussi cherché dans `director._id`, sans résultat. La requête est correcte, mais les données ne permettent pas d'y répondre.

**15. Films sans résumé.** `db.films.find({ summary: { $exists: false } })` ne renvoie rien, car le champ est toujours présent. En cherchant un résumé vide avec `{ summary: { $in: ["", null] } }`, on trouve Star Wars, épisode IX. `null` couvre aussi les champs absents.

**16. Leonardo DiCaprio en 1997**
```javascript
db.films.find({ actors: { $elemMatch: { first_name: "Leonardo", last_name: "DiCaprio" } }, year: 1997 })
```
Résultat : Titanic. `$elemMatch` impose que le prénom et le nom soient ceux du même acteur.

**17. Leonardo DiCaprio ou 1997**
```javascript
db.films.find({ $or: [
  { actors: { $elemMatch: { first_name: "Leonardo", last_name: "DiCaprio" } } },
  { year: 1997 } ] })
```
Neuf films : Jackie Brown, Le monde perdu : Jurassic Park, Starship Troopers, Titanic, Volte/Face, On connaît la chanson (tous de 1997), Inception (2010), Django Unchained (2012) et The Revenant (2015).

## Bilan

Avec Redis, on choisit la structure selon l'opération voulue, car on ne lit une donnée que par sa clé. MongoDB permet d'interroger n'importe quel champ, mais il faut regarder les documents avant d'écrire une requête : les questions 14 et 15 donnent zéro résultat à cause des données et non de la syntaxe.
