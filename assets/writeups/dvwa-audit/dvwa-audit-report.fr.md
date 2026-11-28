# Rapport d'Audit de Sécurité - Application Web DVWA (Niveau Faible)

## Contexte
Ce rapport regroupe les vulnérabilités identifiées lors de mon travail sur DVWA (Injection SQL et Cross-Site Scripting) sous la forme d'un audit de sécurité professionnel.

Les writeups d'origine expliquent le fonctionnement de chaque attaque. L'objectif ici est différent : présenter les mêmes résultats tels qu'un client les recevrait, afin que chaque vulnérabilité puisse être comprise, priorisée et corrigée par une équipe de développement :
- Quelle est sa gravité (score et vecteur CVSS 3.1)
- Quelle preuve démontre son existence
- Ce qu'un attaquant peut concrètement en faire
- Comment la corriger, au niveau du code

Les démonstrations d'exploitation détaillées sont disponibles dans les writeups d'origine :
- [Injection SQL - De l'Exploitation Error-Based à la Blind Injection](viewer.html?file=SQLinjection-low.md)
- [XSS - De l'Injection à l'Impact Réel](viewer.html?file=xss-dvwa.md)


### Périmètre et Environnement

| Élément | Valeur |
|---|---|
| Application | Damn Vulnerable Web Application (DVWA) |
| Déploiement | Docker, lab local (`127.0.0.1`), base MariaDB |
| Niveau de sécurité | Faible |
| Approche | Boîte grise : compte utilisateur authentifié, code source de l'application disponible |
| Modules audités | SQL Injection, XSS (Reflected), XSS (Stored), gestion de session |
| Hors périmètre | Autres modules DVWA, hôte sous-jacent et configuration Docker |

DVWA est volontairement vulnérable. Les failles ci-dessous sont donc attendues pour cette application, mais elles sont documentées exactement comme elles le seraient pour un système en production.


### Échelle de Sévérité

Chaque faille est notée avec **CVSS v3.1** (score de base). Le vecteur est fourni pour que chaque choix de métrique puisse être vérifié.

| Sévérité | Score CVSS |
|---|---|
| Critique | 9.0 - 10.0 |
| Élevée | 7.0 - 8.9 |
| Moyenne | 4.0 - 6.9 |
| Faible | 0.1 - 3.9 |

---


## Synthèse

Cinq vulnérabilités ont été identifiées. La plus grave est une injection SQL dans la fonctionnalité de recherche d'utilisateur, qui donne à n'importe quel utilisateur authentifié un accès en lecture à toute la base de données de l'application, hashs de mots de passe compris.

Les deux failles Cross-Site Scripting sont aggravées par une faiblesse dans la gestion de session : le cookie de session est lisible depuis JavaScript, ce qui transforme n'importe quel XSS en prise de contrôle de compte potentielle.

Les cinq problèmes partagent la même cause racine : **la saisie utilisateur est considérée comme fiable**. Elle est concaténée dans les requêtes SQL et écrite dans les pages HTML sans paramétrage ni encodage.

| ID | Vulnérabilité | CVSS 3.1 | Sévérité | Priorité |
|---|---|---|---|---|
| DVWA-01 | Injection SQL dans le paramètre `id` | 7.6 | Élevée | 1 |
| DVWA-02 | XSS stocké dans le livre d'or | 5.4 | Moyenne | 2 |
| DVWA-03 | XSS réfléchi dans le paramètre `name` | 6.1 | Moyenne | 3 |
| DVWA-04 | Cookie de session sans attribut `HttpOnly` | 3.1 | Faible | 4 |
| DVWA-05 | Messages d'erreur de la base de données exposés au client | 4.3 | Moyenne | 5 |

**Remarque sur la priorité :** l'ordre de correction ne suit pas strictement le score CVSS. Le XSS stocké obtient un score inférieur au XSS réfléchi car CVSS prend en compte le besoin d'un compte pour l'attaquant (`PR:L`), mais pas la persistance : un payload stocké touche chaque visiteur sans aucun lien de phishing. En pratique c'est le plus dangereux des deux, il est donc corrigé en premier.

---


## DVWA-01 - Injection SQL dans le Paramètre `id`

| **Faille** | **DVWA-01** |
|---|---|
| **Sévérité** | Élevée |
| **CVSS 3.1** | **7.6** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:L/A:L` |
| **CWE** | CWE-89 : Improper Neutralization of Special Elements used in an SQL Command |
| **OWASP Top 10** | A03:2021 - Injection |
| **Emplacement** | `GET /vulnerabilities/sqli/` - paramètre `id` |

### Description

La fonctionnalité de recherche d'utilisateur construit sa requête SQL en concaténant directement le paramètre `id` dans la chaîne de la requête :

```php
$id = $_REQUEST[ 'id' ];
$query  = "SELECT first_name, last_name FROM users WHERE user_id = '$id';";
$result = mysqli_query($GLOBALS["___mysqli_ston"], $query);
```

La saisie n'étant jamais paramétrée, validée ni échappée, un simple guillemet ferme la chaîne littérale et la suite de la saisie est interprétée comme du SQL.

### Preuve

1. L'envoi d'un guillemet simple (`1'`) casse la syntaxe de la requête et renvoie une erreur de syntaxe SQL de MariaDB. La saisie atteint donc la requête sans modification.
2. L'injection d'une condition toujours vraie renvoie **toutes les lignes** de la table `users` au lieu du seul utilisateur demandé. La logique de la requête est contrôlée par l'attaquant.
3. Un payload basé sur `UNION` renvoie le nom de la base courante et la version de MariaDB à la place du prénom et du nom de l'utilisateur. Des données arbitraires peuvent être lues dans la base.
4. Des conditions booléennes (`AND 1=1` / `AND 1=2`) et des délais (`SLEEP(5)`) produisent des différences mesurables dans la réponse. L'injection reste exploitable même si les messages d'erreur sont masqués.

Les payloads complets et les résultats étape par étape sont documentés dans le [writeup Injection SQL](viewer.html?file=SQLinjection-low.md).

### Impact

- **Lecture complète de la base de données** : via `information_schema`, un attaquant peut lister toutes les tables et extraire leur contenu, y compris la table `users` qui contient les identifiants et les hashs de mots de passe.
- **Prise de contrôle de compte** : DVWA stocke les mots de passe en MD5 sans sel, cassés quasi instantanément avec des wordlists publiques. Cela donne accès au compte `admin`.
- **Disponibilité dégradée** : des payloads `SLEEP()` répétés occupent les connexions à la base et peuvent ralentir l'application.

**Justification du score :** la confidentialité est notée Haute car toute la base est lisible. L'intégrité et la disponibilité sont notées Basses et non Hautes : `mysqli_query()` n'exécute pas de requêtes empilées, aucun `UPDATE`/`DELETE` direct n'était donc possible par ce vecteur. Si les requêtes empilées ou le privilège `FILE` étaient disponibles, le score monterait à **8.8** (`C:H/I:H/A:H`).

### Correction

**Correction principale : utiliser des requêtes préparées.** La structure de la requête est envoyée à la base en premier et la saisie utilisateur est liée comme une donnée, elle ne peut donc jamais modifier la logique de la requête :

```php
$id = $_GET['id'];

if (!ctype_digit($id)) {
    http_response_code(400);
    exit('Invalid user ID');
}

$stmt = $mysqli->prepare('SELECT first_name, last_name FROM users WHERE user_id = ?');
$stmt->bind_param('i', $id);
$stmt->execute();
$result = $stmt->get_result();
```

**Défense en profondeur :**
- Valider le type de la saisie (`user_id` est un entier, tout le reste est rejeté avant d'atteindre la base)
- Se connecter avec un compte de base de données limité au `SELECT` sur les tables réellement utilisées
- Hacher les mots de passe avec un algorithme moderne (Argon2id ou bcrypt) pour qu'une fuite n'expose pas directement les identifiants

---


## DVWA-02 - Cross-Site Scripting Stocké dans le Livre d'Or

| **Faille** | **DVWA-02** |
|---|---|
| **Sévérité** | Moyenne |
| **CVSS 3.1** | **5.4** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N` |
| **CWE** | CWE-79 : Improper Neutralization of Input During Web Page Generation |
| **OWASP Top 10** | A03:2021 - Injection |
| **Emplacement** | `POST /vulnerabilities/xss_s/` - paramètres `mtxMessage` et `txtName` |

### Description

Les messages du livre d'or sont enregistrés en base et affichés à chaque visiteur de la page. Avant stockage, la saisie passe uniquement par `mysqli_real_escape_string()` :

```php
$message = trim( $_POST[ 'mtxMessage' ] );
$message = stripslashes( $message );
$message = mysqli_real_escape_string($GLOBALS["___mysqli_ston"], $message);
$query  = "INSERT INTO guestbook ( comment, name ) VALUES ( '$message', '$name' );";
```

Cette fonction protège la requête SQL, pas la page HTML. À l'affichage, aucun encodage de sortie n'est appliqué : tout HTML ou JavaScript contenu dans le message est interprété par le navigateur.

### Preuve

Un message contenant une balise `<script>` a été envoyé dans le livre d'or. Le script s'est exécuté dans le navigateur, puis **s'est exécuté à nouveau à chaque visite suivante de la page**, dans une autre session. Le payload est persistant et ne demande aucune action à la victime à part ouvrir la page.

Les détails sont documentés dans le [writeup XSS](viewer.html?file=xss-dvwa.md).

### Impact

- Chaque utilisateur qui visite le livre d'or exécute le JavaScript de l'attaquant dans le contexte de l'application
- Combiné à DVWA-04, le payload peut lire et exfiltrer les cookies de session, ce qui mène au vol de session
- Le contenu de la page peut être réécrit pour afficher de faux formulaires de connexion ou des instructions trompeuses

**Justification du score :** `PR:L` car poster un message nécessite un compte, `UI:R` car la victime doit ouvrir la page, `S:C` car le code s'exécute dans le navigateur de la victime, en dehors du composant serveur vulnérable.

### Correction

**Correction principale : encoder la sortie selon son contexte.** Les données issues de la base sont traitées comme non fiables au moment où elles sont écrites dans la page :

```php
echo '<div id="guestbook_comments">Name: '
   . htmlspecialchars($row['name'], ENT_QUOTES, 'UTF-8')
   . '<br />Message: '
   . htmlspecialchars($row['comment'], ENT_QUOTES, 'UTF-8')
   . '</div>';
```

**Défense en profondeur :**
- Valider la longueur et le jeu de caractères côté serveur (l'attribut `maxlength` du formulaire est un contrôle côté client, facilement contournable)
- Déployer une Content Security Policy qui bloque les scripts inline (`script-src 'self'`)
- Activer l'attribut `HttpOnly` sur les cookies de session (voir DVWA-04)

Une blacklist sur `<script>` n'est pas une correction valable : des gestionnaires d'événements comme `<img src=x onerror=...>` la contournent immédiatement.

---


## DVWA-03 - Cross-Site Scripting Réfléchi dans le Paramètre `name`

| **Faille** | **DVWA-03** |
|---|---|
| **Sévérité** | Moyenne |
| **CVSS 3.1** | **6.1** - `CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N` |
| **CWE** | CWE-79 : Improper Neutralization of Input During Web Page Generation |
| **OWASP Top 10** | A03:2021 - Injection |
| **Emplacement** | `GET /vulnerabilities/xss_r/` - paramètre `name` |

### Description

Le paramètre `name` est renvoyé dans la réponse HTML sans aucun encodage. La page désactive en plus explicitement l'ancien filtre XSS des navigateurs :

```php
header ("X-XSS-Protection: 0");

if( array_key_exists( "name", $_GET ) && $_GET[ 'name' ] != NULL ) {
    $html .= '<pre>Hello ' . $_GET[ 'name' ] . '</pre>';
}
```

### Preuve

1. Le payload `<script>alert(1)</script>` envoyé dans le paramètre `name` est exécuté par le navigateur, ce qui confirme l'injection JavaScript.
2. Le payload `<script>alert(document.cookie)</script>` affiche le cookie de session `PHPSESSID`, ce qui confirme que le script injecté a accès aux données d'authentification.

### Impact

- Un attaquant envoie un lien piégé à un utilisateur connecté. Quand la victime clique, le script de l'attaquant s'exécute avec la session de la victime
- Le script peut voler le cookie de session (DVWA-04), effectuer des actions au nom de la victime ou modifier la page pour récupérer ses identifiants

**Justification du score :** `PR:N` car l'attaquant n'a pas besoin de compte pour construire le lien, `UI:R` car la victime doit cliquer dessus.

### Correction

**Correction principale : encoder la sortie.**

```php
$name = htmlspecialchars($_GET['name'], ENT_QUOTES, 'UTF-8');
$html .= '<pre>Hello ' . $name . '</pre>';
```

**Défense en profondeur :**
- Supprimer l'en-tête `X-XSS-Protection: 0` et s'appuyer sur une Content Security Policy
- Activer l'attribut `HttpOnly` sur les cookies de session (voir DVWA-04)

---


## DVWA-04 - Cookie de Session sans Attribut `HttpOnly`

| **Faille** | **DVWA-04** |
|---|---|
| **Sévérité** | Faible |
| **CVSS 3.1** | **3.1** - `CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N` |
| **CWE** | CWE-1004 : Sensitive Cookie Without 'HttpOnly' Flag |
| **OWASP Top 10** | A05:2021 - Security Misconfiguration |
| **Emplacement** | Gestion de session (`dvwa/includes/dvwaPage.inc.php`) |

### Description

Le cookie de session est émis sans les attributs `HttpOnly`, `Secure` ni `SameSite`. Le code de session n'active ces attributs qu'au niveau de sécurité `impossible` :

```php
if ($security_level == 'impossible') {
    $httponly = true;
    $samesite = "Strict";
}
else {
    $httponly = false;
    $samesite = "";
}
```

### Preuve

Réponse du serveur après authentification :

```text
Set-Cookie: PHPSESSID=[redacted]; expires=[...]; Max-Age=86400; path=/; domain=127.0.0.1
```

Aucun des attributs de protection n'est présent. Le cookie est lisible depuis JavaScript, comme le montre le payload `document.cookie` de DVWA-03.

### Impact

Seule, cette faiblesse n'est pas exploitable. Son impact vient de la combinaison avec DVWA-02 et DVWA-03 : n'importe quel XSS devient un vecteur de **vol de session**, car le script injecté peut lire l'identifiant de session et l'envoyer vers un serveur contrôlé par l'attaquant.

**Justification du score :** `AC:H` car l'exploitation dépend d'une autre faille d'injection de script.

### Correction

Définir les attributs du cookie pour tous les niveaux de sécurité, avant `session_start()` :

```php
session_set_cookie_params([
    'lifetime' => 86400,
    'path'     => '/',
    'secure'   => true,      // cookie envoyé uniquement en HTTPS
    'httponly' => true,      // non lisible depuis JavaScript
    'samesite' => 'Strict'   // non envoyé sur les requêtes cross-site
]);
```

`HttpOnly` n'empêche pas le XSS. Il limite ce qu'un XSS réussi peut voler, c'est pourquoi DVWA-02 et DVWA-03 doivent tout de même être corrigés à la source.

---


## DVWA-05 - Messages d'Erreur de la Base de Données Exposés au Client

| **Faille** | **DVWA-05** |
|---|---|
| **Sévérité** | Moyenne |
| **CVSS 3.1** | **4.3** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N` |
| **CWE** | CWE-209 : Generation of Error Message Containing Sensitive Information |
| **OWASP Top 10** | A05:2021 - Security Misconfiguration |
| **Emplacement** | `/vulnerabilities/sqli/`, `/vulnerabilities/xss_s/` |

### Description

Lorsqu'une requête échoue, l'erreur brute de la base est affichée directement dans la page :

```php
$result = mysqli_query($GLOBALS["___mysqli_ston"], $query) or die( '<pre>' . mysqli_error($GLOBALS["___mysqli_ston"]) . '</pre>' );
```

### Preuve

L'envoi de `1'` dans le paramètre `id` renvoie l'erreur de syntaxe MariaDB complète dans la réponse, avec le nom du moteur de base de données et le fragment de requête où l'analyse a échoué.

### Impact

L'erreur révèle le moteur de base de données, la structure de la requête et la façon dont la saisie y est insérée. Ce sont précisément ces informations qui ont permis de construire rapidement les payloads de DVWA-01 (nombre de colonnes, type de guillemets, syntaxe de commentaire).

Cette faille ne crée pas de vulnérabilité à elle seule, mais elle réduit fortement l'effort nécessaire pour en exploiter une.

### Correction

- Journaliser l'erreur détaillée côté serveur et renvoyer un message générique à l'utilisateur :

```php
try {
    $stmt->execute();
} catch (mysqli_sql_exception $e) {
    error_log($e->getMessage());
    http_response_code(500);
    exit('An error occurred. Please try again later.');
}
```

- En production, définir `display_errors = Off` dans `php.ini`

Masquer les erreurs **ne corrige pas** DVWA-01 : comme le montrent les techniques blind, l'injection reste exploitable sans aucune erreur visible.

---


## Plan de Remédiation

| Priorité | Action | Corrige |
|---|---|---|
| 1 | Remplacer les requêtes SQL concaténées par des requêtes préparées | DVWA-01 |
| 2 | Appliquer `htmlspecialchars()` sur chaque sortie contrôlée par l'utilisateur | DVWA-02, DVWA-03 |
| 3 | Activer `HttpOnly`, `Secure` et `SameSite` sur les cookies de session | DVWA-04 |
| 4 | Remplacer `die(mysqli_error())` par une journalisation côté serveur et des messages génériques | DVWA-05 |
| 5 | Déployer une Content Security Policy qui bloque les scripts inline | Défense en profondeur pour DVWA-02, DVWA-03 |
| 6 | Restreindre les privilèges du compte de base de données et migrer le hachage des mots de passe vers Argon2id | Limite l'impact de DVWA-01 |

Les deux premières actions éliminent à elles seules les trois failles les plus graves. Ce sont aussi les moins coûteuses : chacune représente une modification de quelques lignes par requête ou par sortie concernée.

---


## Conclusion

L'audit de DVWA montre comment un seul défaut de conception, faire confiance à la saisie utilisateur, produit plusieurs vulnérabilités distinctes à différentes couches de l'application : la base de données, la page HTML et la session de l'utilisateur.

Rédiger ce rapport a aussi changé ma façon de voir ces failles par rapport aux writeups d'origine. Prouver qu'un payload fonctionne n'est que la première étape. Ce qui rend une faille utile pour une équipe de développement, c'est une sévérité justifiable métrique par métrique, une preuve reproductible, un impact expliqué en termes de ce que l'attaquant y gagne, et une correction assez précise pour être appliquée directement dans le code.

Le score CVSS est un point de départ, pas un verdict : l'ordre de priorité ci-dessus s'écarte volontairement des scores bruts lorsque le contexte (persistance du XSS stocké, chaînage avec la faiblesse du cookie) rend une faille plus urgente qu'une autre.
