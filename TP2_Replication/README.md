# TP n°2 : réplication et tolérance aux pannes avec MongoDB

## Principe

Répliquer, c'est garder la même donnée sur plusieurs serveurs pour que le service continue si l'un d'eux tombe. MongoDB suit un modèle maître-esclave, qu'il nomme *Primary* et *Secondary*. Le groupe de serveurs s'appelle un *replica set*.

```mermaid
flowchart LR
  C[Client] -->|écritures, et lectures par défaut| P[(Primary 27018)]
  P -->|oplog| S1[(Secondary 27019)]
  P -->|oplog| S2[(Secondary 27020)]
  S1 <-.->|heartbeat| S2
  P <-.->|heartbeat| S1
  P <-.->|heartbeat| S2
```

- Le Primary reçoit toutes les écritures et les note dans son journal, l'*oplog*. Les Secondaries copient ce journal et rejouent les opérations.
- Les nœuds s'envoient un signal (*heartbeat*) toutes les 2 secondes, ce qui leur permet de repérer une panne.
- Si le réseau se coupe en deux, seul le groupe qui a la majorité des votes peut avoir un Primary. On évite ainsi deux maîtres qui accepteraient des écritures contradictoires.

## Manipulations

Tout est rejoué par `./manipulations.sh`, sur une seule machine et avec MongoDB 9.0.9. Les vidéos utilisent l'ancien client `mongo`, remplacé ici par `mongosh`.

### 1. Démarrer trois serveurs

```bash
mkdir disque1 disque2 disque3
mongod --replSet monReplica --port 27018 --dbpath disque1
mongod --replSet monReplica --port 27019 --dbpath disque2
mongod --replSet monReplica --port 27020 --dbpath disque3
```

Chaque commande occupe un terminal. Le nom donné à `--replSet` doit être identique partout. Le port et le répertoire doivent être différents, car les trois serveurs partagent la même machine. À ce stade, ils attendent d'être initialisés.

### 2. Former le groupe

```javascript
// mongosh --port 27018
rs.initiate()
rs.add("localhost:27019")
rs.add("localhost:27020")
```

`rs.initiate()` peut enregistrer le nom de la machine au lieu de `localhost`. Il faut alors utiliser ce nom dans `rs.add()`, d'où la vérification du champ `host` faite dans la vidéo.

`rs.status()` donne :
```
localhost:27018 PRIMARY
localhost:27019 SECONDARY
localhost:27020 SECONDARY
```

| Commande | Ce qu'elle montre |
|---|---|
| `rs.conf()` | la configuration : hôtes, priorités, votes |
| `rs.status()` | l'état en direct : rôle, santé, dernière opération répliquée |
| `db.hello()` (ancien `isMaster`) | le rôle du nœud auquel on est connecté |

Par défaut, chaque membre a une priorité de 1 et un vote.

### 3. Écrire sur le Primary, lire sur un Secondary

```javascript
use demo1
db.createCollection("personne")
db.personne.insertMany([{ nom: "Dupont" }, { nom: "Codd" }, { nom: "Martin" }])
```

Sur 27019 :

| Action | Résultat |
|---|---|
| `db.personne.find()` avec `readPref` secondary | 3 documents, donc la réplication a eu lieu |
| `db.personne.insertOne(...)` | erreur `NotWritablePrimary` |

Dans la vidéo, la lecture est refusée tant qu'on n'a pas exécuté `rs.secondaryOk()` (ex-`rs.slaveOk()`). Avec `mongosh`, connecté directement au nœud, la lecture a fonctionné sans cette commande. Une application, elle, se connecte à tout le replica set et lit sur le Primary, sauf si elle demande autre chose avec `readPreference`.

### 4. Simuler une panne

J'ai arrêté le Primary (équivalent de Ctrl+C), qui était alors 27019 :

```
localhost:27018 SECONDARY
localhost:27019 (not reachable/healthy)
localhost:27020 PRIMARY
```

Un nouveau Primary a été élu en environ 16 s. Lors d'un autre essai, avec un arrêt brutal (`kill -9`), il a fallu environ 10 s, soit le délai par défaut au bout duquel un nœud déclare le Primary perdu (`electionTimeoutMillis`). Une fois redémarré, 27019 est revenu comme Secondary.

En arrêtant un deuxième nœud sur les trois, le dernier est resté Secondary : lecture possible, écriture refusée.

### 5. Ajouter un arbitre

```bash
mkdir arbitre1
mongod --replSet monReplica --port 27021 --dbpath arbitre1
```
```javascript
rs.addArb("localhost:27021")
```

La commande a d'abord échoué (`NewReplicaSetConfigurationIncompatible`). Les versions récentes demandent de fixer le *write concern* par défaut avant d'ajouter un arbitre :

```javascript
db.adminCommand({ setDefaultRWConcern: 1, defaultWriteConcern: { w: "majority" } })
```

L'arbitre apparaît ensuite avec l'état `ARBITER`, 1 vote et une priorité de 0. La vidéo le cite comme exemple de nœud sans droit de vote, mais c'est l'inverse : voter est son seul rôle.

Avec trois nœuds de données, cet arbitre n'apporte rien. À quatre votants, la majorité passe à trois et on ne tolère toujours qu'une panne. Il sert surtout avec deux nœuds de données.

| Votants | Majorité | Pannes tolérées |
|---|---|---|
| 2 | 2 | 0 |
| 3 | 2 | 1 |
| 4 | 3 | 1 |
| 5 | 3 | 2 |

## Questions

La numérotation est celle de l'énoncé, qui passe de 35 à 37.

### Compréhension de base

**1. Qu'est-ce qu'un Replica Set ?** Un groupe de processus `mongod` qui conservent les mêmes données, avec un Primary et des Secondaries.

**2. Rôle du Primary.** Il reçoit toutes les écritures, les inscrit dans l'oplog et répond aux lectures par défaut.

**3. Rôle des Secondaries.** Ils tiennent une copie à jour en rejouant l'oplog et peuvent remplacer le Primary.

**4. Pourquoi ne pas écrire sur un Secondary ?** Deux nœuds pourraient modifier le même document différemment, et il faudrait ensuite réconcilier les versions. Avec un seul point d'écriture, toutes les opérations ont un ordre unique.

**5. Cohérence forte.** Une lecture renvoie la dernière écriture confirmée. MongoDB s'en approche par défaut en lisant et en écrivant sur le Primary. La garantie complète, y compris pendant une bascule, demande les options de la question 23.

**6. `primary` ou `secondary` ?** Avec `primary` (défaut), on lit sur le Primary, et la lecture échoue s'il n'y en a pas. Avec `secondary`, on lit sur un Secondary, avec un risque de retard.

**7. Quand lire sur un Secondary ?** Pour des statistiques ou des rapports lourds, pour lire depuis un serveur géographiquement proche, ou pour continuer à lire sans Primary. Il faut que quelques secondes de retard soient acceptables.

### Commandes et configuration

**8. Initialiser un Replica Set.** `rs.initiate()`

**9. Ajouter un nœud.** `rs.add("hote:port")`, depuis le Primary.

**10. Afficher l'état.** `rs.status()`

**11. Identifier le rôle d'un nœud.** `rs.status().myState` renvoie 1 (Primary), 2 (Secondary) ou 7 (Arbitre). `db.hello()` donne aussi `isWritablePrimary`, `secondary` et `arbiterOnly`.

**12. Forcer le basculement.** `rs.stepDown()` sur le Primary. Après cette commande, le Primary est passé de 27018 à 27019.

**13. Désigner un arbitre, et pourquoi ?** `rs.addArb("hote:port")`. Il apporte une voix à moindre coût quand on n'a que deux serveurs de données.

**14. Secondary avec un délai**
```javascript
cfg = rs.conf()
cfg.members[2].priority = 0
cfg.members[2].hidden = true
cfg.members[2].secondaryDelaySecs = 120
rs.reconfig(cfg)
```
`slaveDelay` s'appelle `secondaryDelaySecs` depuis MongoDB 5.0. La priorité 0 est obligatoire, car un nœud en retard ne doit pas devenir Primary.

### Résilience et tolérance aux pannes

**15. Primary en panne et pas de majorité.** Aucune élection n'aboutit. Les écritures sont refusées et seules les lectures sur les Secondaries restent possibles. C'est ce que j'ai observé avec deux nœuds arrêtés sur trois.

**16. Choix du nouveau Primary.** Le candidat doit avoir une priorité supérieure à 0, obtenir la majorité des votes et avoir un oplog au moins aussi récent que celui des votants. À état égal, la priorité la plus haute finit par l'emporter.

**17. Qu'est-ce qu'une élection ?** Le vote par lequel les membres désignent un Primary. Elle a lieu à l'initialisation, quand le Primary ne répond plus, après `rs.stepDown()` ou après certaines reconfigurations. Le protocole est dérivé de Raft.

**18. Auto-dégradation.** Un Primary qui ne voit plus la majorité des votants abandonne son rôle et devient Secondary. Le groupe passe alors en lecture seule. Cela arrive quand trop de nœuds tombent ou quand le réseau est coupé.

**19. Pourquoi un nombre impair ?** Un quatrième nœud votant ne permet pas de supporter une panne de plus que trois (voir le tableau plus haut). Un nombre impair évite aussi un partage égal en cas de coupure réseau.

**20. Partition réseau.** Le côté majoritaire garde ou élit un Primary, l'autre passe en lecture seule. Au retour du réseau, les nœuds isolés rattrapent leur retard. Les écritures non répliquées d'un ancien Primary sont annulées (*rollback*).

### Scénarios pratiques

**21. Primary (27017), Secondary (27018), Arbitre (27019) : le Primary tombe.** Le Secondary et l'arbitre font deux voix sur trois, donc 27018 devient Primary. Il est alors le seul à avoir les données : une écriture en `w: "majority"` reste en attente, faute d'un second nœud pour la confirmer.

**22. Utilité d'un délai de 120 s.** On dispose de deux minutes pour réagir à une erreur, par exemple une collection supprimée par mégarde, et récupérer les données sur ce nœud. En pratique, on choisit plutôt une heure ou plus. Ce n'est pas une sauvegarde : passé le délai, l'erreur est répliquée.

**23. Lecture toujours à jour, même en cas de bascule.** `writeConcern: { w: "majority" }` et `readConcern: "linearizable"`, avec lecture sur le Primary. Le Primary vérifie alors auprès de la majorité qu'il est toujours en place avant de répondre. C'est plus lent, et il faut ajouter `maxTimeMS` pour ne pas attendre sans fin. `readConcern: "majority"` ne suffit pas : la donnée lue ne sera pas annulée, mais elle peut ne pas être la plus récente.

**24. Écriture confirmée par au moins deux nœuds.** `{ writeConcern: { w: 2, wtimeout: 5000 } }`. Avec trois nœuds, `w: "majority"` revient au même et s'adapte si le groupe grandit.

**25. Donnée obsolète lue sur un Secondary.** L'étudiant a lu avant que le Secondary ait rejoué l'opération. Pour l'éviter, il peut lire sur le Primary, ou utiliser une session causale avec lectures et écritures en `majority`, qui garantit de relire ses propres écritures.

**26. Trouver le Primary**
```javascript
rs.status().members.find(m => m.stateStr === "PRIMARY").name
db.hello().primary
```

**27. Bascule manuelle sans interruption majeure.** On vérifie que les Secondaries sont à jour (`rs.printSecondaryReplicationInfo()`), puis on exécute `rs.stepDown(60)` sur le Primary. Il attend qu'un Secondary l'ait rattrapé, puis renonce à être réélu pendant 60 s. Les écritures s'arrêtent pendant l'élection ; les pilotes récents les réessaient une fois automatiquement (`retryWrites`).

**28. Ajouter un Secondary en fonctionnement.** Démarrer un `mongod` avec le même `--replSet` et un répertoire vide, puis `rs.add("hote:port")` sur le Primary. Le nœud copie les données (`STARTUP2`), puis passe en `SECONDARY`. Sur une grosse base, on l'ajoute d'abord avec `{ priority: 0, votes: 0 }` pour qu'il ne pèse pas sur les votes pendant la copie.

**29. Retirer un nœud défectueux.** `rs.remove("hote:port")`

**30. Nœud caché**
```javascript
cfg = rs.conf()
cfg.members[2].priority = 0
cfg.members[2].hidden = true
rs.reconfig(cfg)
```
Les applications ne le voient plus, mais il se réplique et vote toujours. On le réserve aux sauvegardes ou aux analyses.

**31. Primary préféré.** Lui donner la plus haute priorité :
```javascript
cfg = rs.conf()
cfg.members[1].priority = 2
rs.reconfig(cfg)
```
Dès qu'il est à jour, il provoque une élection et prend la place.

**32. Vérifier le retard d'un Secondary.** `rs.printSecondaryReplicationInfo()`. Mon résultat pour 27019 : `replLag: '0 secs (0 hrs) behind the primary'`.

### Questions complémentaires

**33. `rs.freeze()`.** `rs.freeze(120)` empêche un Secondary de se présenter à une élection pendant 120 s. C'est utile pendant une maintenance, pour écarter un nœud ; `rs.freeze(0)` annule.

**34. Redémarrer sans perdre la configuration.** Elle est enregistrée dans la base `local` de chaque nœud. Il suffit de relancer `mongod` avec les mêmes `--dbpath` et `--replSet`, sans refaire `rs.initiate()`. Pour ne pas couper le service, on redémarre les Secondaries un par un, puis on fait un `rs.stepDown()` avant de redémarrer l'ancien Primary.

**35. Surveiller la réplication en temps réel.** Dans le shell : `rs.status()`, `rs.printSecondaryReplicationInfo()` et `rs.printReplicationInfo()` pour la durée couverte par l'oplog. Dans le journal de `mongod`, on suit les composants `REPL` et `ELECTION`, plus détaillés après `db.setLogLevel(1, "replication")`. `mongostat --discover` affiche tous les nœuds en continu.

**37. Arbitre : pourquoi ne stocke-t-il pas de données ?** Il n'est là que pour voter, donc une petite machine suffit. En contrepartie, il ne peut pas devenir Primary et n'ajoute aucune copie des données.

**38. Vérifier la latence de réplication.** On compare l'`optimeDate` du Primary et celui de chaque Secondary :
```javascript
const s = rs.status().members, p = s.find(m => m.stateStr === "PRIMARY")
s.filter(m => m.stateStr === "SECONDARY").forEach(m => print(m.name, (p.optimeDate - m.optimeDate) / 1000, "s"))
```

**39. Commande qui affiche le retard.** `rs.printSecondaryReplicationInfo()`, qui remplace `rs.printSlaveReplicationInfo()`.

**40. Asynchrone ou synchrone ?** En synchrone, l'écriture est confirmée une fois présente sur les copies : c'est plus sûr et plus lent. En asynchrone, la confirmation n'attend pas les copies. MongoDB réplique de façon asynchrone, mais le *write concern* permet d'attendre : `w: 1` confirme dès le Primary, `w: "majority"` attend une majorité. Depuis la version 5.0, `majority` est la valeur par défaut dans la plupart des configurations, alors que les vidéos décrivent le comportement `w: 1`.

**41. Modifier la configuration sans redémarrer ?** Oui, avec `rs.reconfig()` sur le Primary. Certains changements, comme les priorités, peuvent provoquer une élection.

**42. Secondary en retard de plusieurs minutes.** Ses lectures sont périmées et il est mal placé pour être élu. S'il prend plus de retard que ce que couvre l'oplog, il ne peut plus rattraper et doit refaire une copie complète.

**43. Conflits de données.** Avec un seul Primary, il n'y a pas d'écritures concurrentes à réconcilier. Il reste un cas : un ancien Primary revient avec des écritures jamais répliquées. MongoDB les annule et les enregistre dans un dossier `rollback`. Avec `w: "majority"`, une écriture confirmée ne subit pas ce sort.

**44. Plusieurs Primary à la fois ?** Non, car il ne peut pas y avoir deux majorités. Lors d'une coupure, l'ancien Primary peut se croire en place quelques secondes, mais il ne peut plus confirmer d'écriture en `majority` et abandonne son rôle.
