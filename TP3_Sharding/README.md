# TP n°3 : partitionnement (sharding) sous MongoDB

## Principe

Le sharding découpe une collection entre plusieurs serveurs. On s'en sert quand une seule machine ne suffit plus pour le volume ou le débit.

```mermaid
flowchart TB
  C[Client ou programme Python] --> R["mongos, port 27017"]
  R <-->|où sont les données ?| K[("config server, port 27019")]
  R --> S1[("shard 1, port 20004")]
  R --> S2[("shard 2, port 20005")]
```

Le client ne parle qu'au `mongos`. Celui-ci consulte les métadonnées du config server, puis envoie la requête au bon shard.

## Mise en place

Le script `./cluster.sh` fait toutes ces étapes ; `./cluster.sh stop` arrête le cluster. J'ai utilisé MongoDB 9.0.9.

**1. Config server**
```bash
mkdir configsvrdb serv1 serv2
mongod --configsvr --replSet replicaconfig --dbpath configsvrdb --port 27019
mongosh --port 27019 --eval 'rs.initiate()'
```
Même seul, il doit être initialisé comme replica set. En production, il en faut trois : si les métadonnées sont perdues, on ne sait plus où sont les données.

**2. Shards**
```bash
mongod --replSet replicashard1 --dbpath serv1 --shardsvr --port 20004
mongod --replSet replicashard2 --dbpath serv2 --shardsvr --port 20005
mongosh --port 20004 --eval 'rs.initiate()'
mongosh --port 20005 --eval 'rs.initiate()'
```

**3. Routeur**
```bash
mongos --configdb replicaconfig/localhost:27019
```
L'énoncé demande si `mongos` doit être répliqué. Non : il ne stocke rien et ne fait pas partie d'un replica set. On en lance plusieurs, souvent un par serveur d'application, pour éviter qu'une panne coupe l'accès.

**4. Déclarer les shards et partitionner**
```javascript
// mongosh, connecté au mongos
sh.addShard("replicashard1/localhost:20004")
sh.addShard("replicashard2/localhost:20005")
sh.enableSharding("mabasefilms")
sh.shardCollection("mabasefilms.films", { titre: 1 })
```

## Expérience : un million de films

### Insertion

| Méthode | Films insérés | Débit |
|---|---|---|
| Un par un (`monappunparun.py`) | 113 747 | environ 560 films/s |
| Par lots de 1000 (`insertion_lots.py`) | 886 253 | environ 64 900 films/s |

À 560 films/s, le million aurait pris une demi-heure. J'ai donc interrompu le programme et terminé par lots, avec le même générateur. L'insertion par lots est ici plus de 100 fois plus rapide : chaque `insert_one` attend un aller-retour et une confirmation, alors qu'un lot partage ce coût entre 1000 films.

### Migration des chunks

J'ai suivi la répartition avec `mongosh suivi.js` et modifié la taille des chunks :

```javascript
db.getSiblingDB("config").settings.updateOne({ _id: "chunksize" }, { $set: { value: 24 } }, { upsert: true })
```

| Taille de chunk | Shard 1 | Shard 2 | Observation |
|---|---|---|---|
| 128 Mo (défaut) | 1 000 000 films, 1 chunk | 0 | aucune migration |
| 8 Mo | 1 000 000 films, 6 chunks | 0 | chunks marqués *jumbo*, aucune migration |
| 24 Mo | 666 330 films, 4 chunks | 333 670 films, 2 chunks | 2 chunks déplacés |

**À 128 Mo**, la collection pèse 124 Mo. Le balancer n'agit que si l'écart entre deux shards atteint trois fois la taille d'un chunk, soit 384 Mo. Il considère donc le cluster comme équilibré.

**À 8 Mo**, la collection est découpée en 6 chunks, puis plus rien ne bouge. Le programme n'utilise que 6 titres, soit environ 166 000 films par titre. Des documents qui ont la même valeur de clé ne peuvent pas être séparés, donc chaque chunk reste à environ 21 Mo. Il dépasse la limite de 8 Mo et MongoDB le marque *jumbo* : il ne peut plus être déplacé.

**À 24 Mo**, après avoir retiré la marque avec la commande `clearJumboFlag`, chaque chunk tient dans la limite. Extrait du suivi :

```
16:07:51  replicashard1 : 1000000 docs, 124.0 Mo, 6 chunk(s)
16:07:59  replicashard1 : 666330 docs, 82.6 Mo, 4 chunk(s) | replicashard2 : 333670 docs, 41.7 Mo, 2 chunk(s)
```

Les titres « L'Homme Silencieux » et « L'Ombre du Temps » sont passés sur le shard 2. Le balancer s'est arrêté là, car l'écart restant (41 Mo) est inférieur à 3 × 24 = 72 Mo.

### Routage

`explain()` après la migration :

| Requête | Étape | Shards interrogés |
|---|---|---|
| `{ titre: "La Nuit Rouge" }` | `SINGLE_SHARD` | shard 1 |
| `{ genre: "Drame" }` | `SHARD_MERGE` | les deux |

### Conclusion de l'expérience

`titre` est une mauvaise clé pour ces données. Avec 6 valeurs, on ne peut pas dépasser 6 chunks utiles, donc un septième shard resterait vide. Une clé hachée sur `_id` répartirait mieux les écritures ; une clé `{ titre: 1, _id: 1 }` permettrait de découper un même titre tout en gardant des recherches ciblées par titre. Je n'ai pas testé ces deux variantes.

## Questions

**1. Qu'est-ce que le sharding et pourquoi l'utiliser ?** C'est le découpage horizontal d'une collection entre plusieurs serveurs. Il permet d'augmenter le stockage et le débit en ajoutant des machines, au lieu d'en acheter une plus grosse.

**2. Sharding ou réplication ?** La réplication copie les mêmes données sur plusieurs nœuds, pour résister aux pannes. Le sharding met des données différentes sur chaque shard, pour absorber la charge. On les combine : chaque shard est un replica set.

**3. Composants.** Les shards stockent les données, les config servers stockent les métadonnées, et les `mongos` routent les requêtes.

**4. Responsabilités des config servers.** Ils conservent la liste des shards, les collections partitionnées avec leur clé, la correspondance entre chunks et shards, et les réglages comme la taille des chunks.

**5. Rôle du `mongos`.** Il reçoit les requêtes, détermine les shards concernés grâce aux métadonnées qu'il garde en cache, puis fusionne les réponses. Pour l'application, tout se passe comme avec un serveur unique.

**6. Comment MongoDB choisit-il le shard d'un document ?** Il lit la valeur de la clé, ou son hachage, cherche le chunk dont l'intervalle la contient, et envoie le document au shard qui possède ce chunk.

**7. Qu'est-ce qu'une clé de sharding ?** Le ou les champs qui servent à répartir les documents. Elle détermine l'équilibre entre les shards et le nombre de shards à interroger pour chaque requête. Une erreur coûte cher à corriger, même si `reshardCollection` le permet depuis MongoDB 5.0.

**8. Critères d'une bonne clé.** Beaucoup de valeurs différentes, aucune valeur trop fréquente, pas de croissance continue, et une présence dans les requêtes courantes. Ici, `titre` échoue sur le premier critère.

**9. Qu'est-ce qu'un chunk ?** Un intervalle continu de valeurs de la clé, attribué à un shard. Sa taille par défaut est de 128 Mo depuis MongoDB 6.0 (64 Mo avant).

**10. Fonctionnement du splitting.** Un chunk trop gros est coupé à une valeur de la clé. Dans les versions récentes, le découpage se fait surtout quand le balancer doit déplacer des données. On peut aussi couper à la main avec `sh.splitAt()`. Un chunk qui ne contient qu'une valeur de clé ne peut pas être coupé.

**11. Rôle du balancer.** C'est un processus de fond, exécuté par le Primary des config servers, qui déplace des données des shards les plus chargés vers les moins chargés.

**12. Quand et comment déplace-t-il des chunks ?** Quand l'écart de volume atteint trois fois la taille d'un chunk. Le shard de destination copie les documents, rattrape les modifications faites pendant la copie, puis le config server enregistre le nouveau propriétaire. Le shard d'origine efface ensuite ses anciens documents. Lectures et écritures continuent, avec une courte pause au moment du changement.

**13. Qu'est-ce qu'un hot shard ?** Un shard qui reçoit bien plus de requêtes que les autres. On l'évite avec une clé mieux répartie, hachée ou composée.

**14. Problème d'une clé monotone.** Avec une date ou un compteur, chaque nouveau document a la plus grande valeur et va dans le dernier chunk. Un seul shard reçoit alors toutes les insertions, et le balancer doit sans cesse déplacer des données.

**15. Activer le sharding.** `sh.enableSharding("base")`, facultatif depuis MongoDB 6.0, puis `sh.shardCollection("base.collection", { cle: 1 })`.

**16. Ajouter un shard.** Démarrer un replica set avec `--shardsvr`, l'initialiser, puis exécuter `sh.addShard("nomReplica/hote:port")` depuis le `mongos`. Le balancer lui envoie ensuite des données.

**17. Vérifier l'état du cluster.** `sh.status()` pour la vue générale, `db.films.getShardDistribution()` pour la répartition d'une collection, `sh.getBalancerState()` et `sh.balancerCollectionStatus("base.collection")` pour le balancer.

**18. Quand choisir une clé hachée ?** Quand la clé est croissante (`_id`, date) et que l'on cherche surtout par égalité. Le hachage disperse les insertions, mais une recherche par intervalle interroge tous les shards. Il ne corrige pas un manque de valeurs : hacher `titre` donnerait encore 6 valeurs.

**19. Quand choisir une clé par plage ?** Quand les requêtes portent souvent sur des intervalles, à condition que la clé ait assez de valeurs et ne soit pas croissante. Les valeurs voisines restent ensemble, donc peu de shards sont interrogés.

**20. Qu'est-ce que le zone sharding ?** On associe des intervalles de la clé à certains shards, avec `sh.addShardToZone()` et `sh.updateZoneKeyRange()`. Exemples : garder les clients européens sur des serveurs situés en Europe, ou placer les données récentes sur les disques les plus rapides.

**21. Requêtes multi-shards.** Si la clé manque dans le filtre, `mongos` envoie la requête à tous les shards concernés (*scatter-gather*), en parallèle, puis fusionne les résultats, tri et limite compris. Le temps de réponse dépend du shard le plus lent.

**22. Optimiser les requêtes.** Inclure la clé, ou le début d'une clé composée, dans les filtres ; créer les index utiles sur chaque shard ; limiter les champs renvoyés ; placer `$match` au début des agrégations ; vérifier avec `explain()` combien de shards sont interrogés.

**23. Shard indisponible.** Si seul son Primary tombe, son replica set en élit un autre. Si tout le shard est perdu, les requêtes qui ne visent que les autres shards fonctionnent encore. Celles qui ont besoin de ce shard échouent, sauf si l'on accepte des résultats incomplets avec `allowPartialResults`.

**24. Migrer une collection existante.** Sauvegarder, choisir la clé, créer l'index correspondant, puis partitionner :
```javascript
db.films.createIndex({ titre: 1 })
sh.shardCollection("mabasefilms.films", { titre: 1 })
```
L'index est obligatoire si la collection contient déjà des données. Au départ, tout reste sur un shard, puis le balancer répartit. Si la base est sur un replica set isolé, on l'ajoute d'abord au cluster comme shard.

**25. Outils et métriques de diagnostic.** `sh.status()` et `getShardDistribution()` pour les déséquilibres et les chunks jumbo, `config.changelog` pour l'historique des migrations, `explain()` pour le ciblage, `mongostat` et `mongotop` pour l'activité de chaque shard, et les journaux de `mongod`. On surveille surtout l'écart de volume entre shards, la part de requêtes envoyées à tous les shards, la latence et le retard de réplication.
