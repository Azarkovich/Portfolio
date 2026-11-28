# Security Audit Report - DVWA Web Application (Low Security)

## Context
This report consolidates the vulnerabilities identified during my work on DVWA (SQL Injection and Cross-Site Scripting) into the format of a professional security audit.

The original write-ups explain how each attack works. The goal here is different: to present the same findings the way a client would receive them, so that each vulnerability can be understood, prioritized and fixed by a development team:
- How severe is it (CVSS 3.1 score and vector)
- What evidence proves it exists
- What an attacker can actually do with it
- How to fix it, at the code level

Detailed exploitation walkthroughs are available in the original write-ups:
- [SQL Injection - From Error-Based to Blind Exploitation](viewer.html?file=SQLinjection-low.md)
- [XSS - From Injection to Real Impact](viewer.html?file=xss-dvwa.md)


### Scope and Environment

| Item | Value |
|---|---|
| Application | Damn Vulnerable Web Application (DVWA) |
| Deployment | Docker, local lab (`127.0.0.1`), MariaDB backend |
| Security level | Low |
| Approach | Grey box: authenticated user account, application source code available |
| Modules in scope | SQL Injection, XSS (Reflected), XSS (Stored), session management |
| Out of scope | Other DVWA modules, underlying host and Docker configuration |

DVWA is intentionally vulnerable. The findings below are expected for this application, but they are documented exactly as they would be for a production system.


### Severity Rating

Each finding is scored with **CVSS v3.1** (base score). The vector string is provided so that every metric choice can be reviewed.

| Rating | CVSS score |
|---|---|
| Critical | 9.0 - 10.0 |
| High | 7.0 - 8.9 |
| Medium | 4.0 - 6.9 |
| Low | 0.1 - 3.9 |

---


## Executive Summary

Five vulnerabilities were identified. The most serious one is a SQL injection in the user lookup feature, which gives any authenticated user read access to the entire application database, including password hashes.

The two Cross-Site Scripting flaws are made more dangerous by a session management weakness: the session cookie is readable from JavaScript, which turns any XSS into a potential account takeover.

All five issues share the same root cause: **user input is trusted**. It is concatenated into SQL queries and written into HTML pages without any parameterization or encoding.

| ID | Vulnerability | CVSS 3.1 | Severity | Fix priority |
|---|---|---|---|---|
| DVWA-01 | SQL Injection in `id` parameter | 7.6 | High | 1 |
| DVWA-02 | Stored XSS in guestbook | 5.4 | Medium | 2 |
| DVWA-03 | Reflected XSS in `name` parameter | 6.1 | Medium | 3 |
| DVWA-04 | Session cookie without `HttpOnly` flag | 3.1 | Low | 4 |
| DVWA-05 | Database error messages disclosed to the client | 4.3 | Medium | 5 |

**Note on priority:** the fix order does not strictly follow the CVSS score. Stored XSS scores lower than Reflected XSS because CVSS counts the attacker's need for an account (`PR:L`), but it does not capture persistence: a stored payload hits every visitor without any phishing link. In practice it is the more dangerous of the two, so it is fixed first.

---


## DVWA-01 - SQL Injection in `id` Parameter

| **Finding** | **DVWA-01** |
|---|---|
| **Severity** | High |
| **CVSS 3.1** | **7.6** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:L/A:L` |
| **CWE** | CWE-89: Improper Neutralization of Special Elements used in an SQL Command |
| **OWASP Top 10** | A03:2021 - Injection |
| **Location** | `GET /vulnerabilities/sqli/` - parameter `id` |

### Description

The user lookup feature builds its SQL query by concatenating the `id` parameter directly into the query string:

```php
$id = $_REQUEST[ 'id' ];
$query  = "SELECT first_name, last_name FROM users WHERE user_id = '$id';";
$result = mysqli_query($GLOBALS["___mysqli_ston"], $query);
```

Since the input is never parameterized, validated or escaped, any quote character closes the string literal and the rest of the input is interpreted as SQL.

### Proof

1. Submitting a single quote (`1'`) breaks the query syntax and returns a SQL syntax error from MariaDB. This confirms the input reaches the query unmodified.
2. Injecting a condition that is always true returns **every row** of the `users` table instead of the single requested user. The query logic is controlled by the attacker.
3. A `UNION`-based payload returns the current database name and the MariaDB version in place of the user's first and last name. Arbitrary data can be read from the database.
4. Boolean conditions (`AND 1=1` / `AND 1=2`) and time delays (`SLEEP(5)`) produce measurable differences in the response. The injection remains exploitable even if error messages are hidden.

Full payloads and step-by-step results are documented in the [SQL Injection write-up](viewer.html?file=SQLinjection-low.md).

### Impact

- **Full read access to the database**: through `information_schema`, an attacker can list every table and dump its content, including the `users` table which stores usernames and password hashes.
- **Account takeover**: DVWA stores passwords as unsalted MD5 hashes, which are cracked almost instantly with public wordlists. This gives access to the `admin` account.
- **Degraded availability**: repeated `SLEEP()` payloads keep database connections busy and can slow the application down.

**Scoring rationale:** confidentiality is rated High because the whole database is readable. Integrity and availability are rated Low and not High: `mysqli_query()` does not execute stacked queries, so no direct `UPDATE`/`DELETE` was possible through this vector. If stacked queries or the `FILE` privilege were available, the score would rise to **8.8** (`C:H/I:H/A:H`).

### Remediation

**Primary fix: use prepared statements.** The query structure is sent to the database first and the user input is bound as data, so it can never change the query logic:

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

**Defense in depth:**
- Validate the input type (`user_id` is an integer, so anything else is rejected before reaching the database)
- Connect with a database account limited to `SELECT` on the tables the feature actually needs
- Hash passwords with a modern algorithm (Argon2id or bcrypt) so that a leak does not directly expose credentials

---


## DVWA-02 - Stored Cross-Site Scripting in Guestbook

| **Finding** | **DVWA-02** |
|---|---|
| **Severity** | Medium |
| **CVSS 3.1** | **5.4** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N` |
| **CWE** | CWE-79: Improper Neutralization of Input During Web Page Generation |
| **OWASP Top 10** | A03:2021 - Injection |
| **Location** | `POST /vulnerabilities/xss_s/` - parameters `mtxMessage` and `txtName` |

### Description

Guestbook entries are saved to the database and displayed to every visitor of the page. Before storage, the input only goes through `mysqli_real_escape_string()`:

```php
$message = trim( $_POST[ 'mtxMessage' ] );
$message = stripslashes( $message );
$message = mysqli_real_escape_string($GLOBALS["___mysqli_ston"], $message);
$query  = "INSERT INTO guestbook ( comment, name ) VALUES ( '$message', '$name' );";
```

This function protects the SQL query, not the HTML page. When the entry is displayed, no output encoding is applied, so any HTML or JavaScript in the message is rendered by the browser.

### Proof

A guestbook entry containing a `<script>` tag was submitted. The script executed in the browser, then **executed again on every subsequent visit to the page**, in a different session. The payload is persistent and requires no action from the victim other than opening the page.

Details are documented in the [XSS write-up](viewer.html?file=xss-dvwa.md).

### Impact

- Every user who visits the guestbook runs the attacker's JavaScript in the context of the application
- Combined with DVWA-04, the payload can read and exfiltrate session cookies, leading to session hijacking
- The page content can be rewritten to display fake login forms or misleading instructions

**Scoring rationale:** `PR:L` because posting requires an account, `UI:R` because the victim must open the page, `S:C` because the code runs in the victim's browser, outside the vulnerable server component.

### Remediation

**Primary fix: encode output according to its context.** Data from the database is treated as untrusted when it is written into the page:

```php
echo '<div id="guestbook_comments">Name: '
   . htmlspecialchars($row['name'], ENT_QUOTES, 'UTF-8')
   . '<br />Message: '
   . htmlspecialchars($row['comment'], ENT_QUOTES, 'UTF-8')
   . '</div>';
```

**Defense in depth:**
- Validate input length and character set server side (the `maxlength` attribute on the form is a client-side control and can be bypassed)
- Deploy a Content Security Policy that blocks inline scripts (`script-src 'self'`)
- Set the `HttpOnly` flag on session cookies (see DVWA-04)

Blacklisting `<script>` is not a valid fix: event handlers such as `<img src=x onerror=...>` bypass it immediately.

---


## DVWA-03 - Reflected Cross-Site Scripting in `name` Parameter

| **Finding** | **DVWA-03** |
|---|---|
| **Severity** | Medium |
| **CVSS 3.1** | **6.1** - `CVSS:3.1/AV:N/AC:L/PR:N/UI:R/S:C/C:L/I:L/A:N` |
| **CWE** | CWE-79: Improper Neutralization of Input During Web Page Generation |
| **OWASP Top 10** | A03:2021 - Injection |
| **Location** | `GET /vulnerabilities/xss_r/` - parameter `name` |

### Description

The `name` parameter is echoed back into the HTML response without any encoding. The page also explicitly disables the legacy browser XSS filter:

```php
header ("X-XSS-Protection: 0");

if( array_key_exists( "name", $_GET ) && $_GET[ 'name' ] != NULL ) {
    $html .= '<pre>Hello ' . $_GET[ 'name' ] . '</pre>';
}
```

### Proof

1. The payload `<script>alert(1)</script>` submitted in the `name` parameter is executed by the browser, confirming JavaScript injection.
2. The payload `<script>alert(document.cookie)</script>` displays the `PHPSESSID` session cookie, confirming that the injected script can access authentication data.

### Impact

- An attacker sends a crafted link to a logged-in user. When the victim clicks it, the attacker's script runs with the victim's session
- The script can steal the session cookie (DVWA-04), perform actions on behalf of the victim or modify the page to phish credentials

**Scoring rationale:** `PR:N` because the attacker does not need an account to craft the link, `UI:R` because the victim must click it.

### Remediation

**Primary fix: encode output.**

```php
$name = htmlspecialchars($_GET['name'], ENT_QUOTES, 'UTF-8');
$html .= '<pre>Hello ' . $name . '</pre>';
```

**Defense in depth:**
- Remove the `X-XSS-Protection: 0` header and rely on a Content Security Policy instead
- Set the `HttpOnly` flag on session cookies (see DVWA-04)

---


## DVWA-04 - Session Cookie Without `HttpOnly` Flag

| **Finding** | **DVWA-04** |
|---|---|
| **Severity** | Low |
| **CVSS 3.1** | **3.1** - `CVSS:3.1/AV:N/AC:H/PR:N/UI:R/S:U/C:L/I:N/A:N` |
| **CWE** | CWE-1004: Sensitive Cookie Without 'HttpOnly' Flag |
| **OWASP Top 10** | A05:2021 - Security Misconfiguration |
| **Location** | Session management (`dvwa/includes/dvwaPage.inc.php`) |

### Description

The session cookie is issued without the `HttpOnly`, `Secure` or `SameSite` attributes. The session code only enables these flags at the `impossible` security level:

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

### Proof

Server response after authentication:

```text
Set-Cookie: PHPSESSID=[redacted]; expires=[...]; Max-Age=86400; path=/; domain=127.0.0.1
```

None of the protective attributes are present. The cookie is readable from JavaScript, as demonstrated by the `document.cookie` payload in DVWA-03.

### Impact

On its own, this issue cannot be exploited. Its impact comes from the combination with DVWA-02 and DVWA-03: any XSS becomes a **session hijacking** vector, because the injected script can read the session identifier and send it to an attacker-controlled server.

**Scoring rationale:** `AC:H` because exploitation depends on a separate script injection flaw.

### Remediation

Set the cookie attributes for every security level, before `session_start()`:

```php
session_set_cookie_params([
    'lifetime' => 86400,
    'path'     => '/',
    'secure'   => true,      // cookie only sent over HTTPS
    'httponly' => true,      // not readable from JavaScript
    'samesite' => 'Strict'   // not sent on cross-site requests
]);
```

`HttpOnly` does not prevent XSS. It limits what a successful XSS can steal, which is why DVWA-02 and DVWA-03 must still be fixed at the source.

---


## DVWA-05 - Database Error Messages Disclosed to the Client

| **Finding** | **DVWA-05** |
|---|---|
| **Severity** | Medium |
| **CVSS 3.1** | **4.3** - `CVSS:3.1/AV:N/AC:L/PR:L/UI:N/S:U/C:L/I:N/A:N` |
| **CWE** | CWE-209: Generation of Error Message Containing Sensitive Information |
| **OWASP Top 10** | A05:2021 - Security Misconfiguration |
| **Location** | `/vulnerabilities/sqli/`, `/vulnerabilities/xss_s/` |

### Description

When a query fails, the raw database error is printed directly into the page:

```php
$result = mysqli_query($GLOBALS["___mysqli_ston"], $query) or die( '<pre>' . mysqli_error($GLOBALS["___mysqli_ston"]) . '</pre>' );
```

### Proof

Submitting `1'` in the `id` parameter returns the full MariaDB syntax error in the response, including the database engine name and the fragment of the query where parsing failed.

### Impact

The error reveals the database engine, the structure of the query and how the input is inserted into it. This information is what allowed the payloads of DVWA-01 to be built quickly and precisely (column count, quoting style, comment syntax).

This finding does not create a vulnerability on its own, but it significantly reduces the effort needed to exploit one.

### Remediation

- Log the detailed error server side and return a generic message to the user:

```php
try {
    $stmt->execute();
} catch (mysqli_sql_exception $e) {
    error_log($e->getMessage());
    http_response_code(500);
    exit('An error occurred. Please try again later.');
}
```

- In production, set `display_errors = Off` in `php.ini`

Hiding errors is **not** a fix for DVWA-01: as shown by the blind techniques, the injection stays exploitable without any visible error.

---


## Remediation Roadmap

| Priority | Action | Fixes |
|---|---|---|
| 1 | Replace concatenated SQL queries with prepared statements | DVWA-01 |
| 2 | Apply `htmlspecialchars()` on every user-controlled output | DVWA-02, DVWA-03 |
| 3 | Set `HttpOnly`, `Secure` and `SameSite` on session cookies | DVWA-04 |
| 4 | Replace `die(mysqli_error())` with server-side logging and generic messages | DVWA-05 |
| 5 | Deploy a Content Security Policy blocking inline scripts | Defense in depth for DVWA-02, DVWA-03 |
| 6 | Restrict database account privileges and migrate password hashing to Argon2id | Limits the impact of DVWA-01 |

The first two actions alone eliminate the three most serious findings. They are also the cheapest: each one is a change of a few lines per affected query or output.

---


## Conclusion

The DVWA audit shows how a single design flaw, trusting user input, produces several distinct vulnerabilities at different layers of the application: the database, the HTML page and the user's session.

Writing this report also changed how I look at these flaws compared to the original write-ups. Proving that a payload works is only the first step. What makes a finding useful to a development team is a severity that can be justified metric by metric, evidence that can be reproduced, an impact explained in terms of what an attacker gains, and a fix precise enough to be applied directly in the code.

The CVSS score is a starting point, not the final word: the priority order above deliberately differs from the raw scores where the business context (persistence of the stored XSS, chaining with the cookie flaw) makes one issue more urgent than another.
