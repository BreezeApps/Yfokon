# Serveur Yfokon

Synchronise Yfokon entre vos appareils et le rend accessible dans un navigateur. Un seul programme, une base SQLite, pas de mot de passe : la connexion passe par votre SSO.

## Ce qu'il faut

- Une machine 64 bits (x86_64 ou ARM64) allumée en permanence : NAS, VPS, Raspberry Pi.
- Une adresse en **HTTPS**, par exemple `https://taches.exemple.fr`, assurée par un proxy (Caddy, nginx, celui du NAS).
- Un SSO compatible **OpenID Connect** : Authentik, Keycloak, Pocket ID, Google, etc.

L'administrateur du serveur peut lire les tâches : elles ne sont pas chiffrées dans la base.

## 1. Déclarer Yfokon dans le SSO

Créez un client **confidentiel** (avec secret), avec :

- adresse de retour : `https://taches.exemple.fr/auth/callback`
- scopes : `openid email`
- flux : « authorization code » (PKCE est utilisé)

Les jetons doivent être signés avec une clé du SSO (RS256, ES256, EdDSA...). La signature HS256 est refusée.

## 2. Démarrer le serveur

Copiez [`compose.yml`](compose.yml), remplissez les variables, puis lancez `docker compose up -d`.

| Variable | Rôle |
|---|---|
| `PUBLIC_URL` | Adresse publique, en HTTPS, sans chemin |
| `OIDC_ISSUER` | Adresse du SSO, exactement comme il l'annonce dans `/.well-known/openid-configuration` (attention au `/` final) |
| `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | Donnés par le SSO |
| `ALLOWED_EMAILS` | Adresses autorisées, séparées par des virgules |
| `ADMIN_EMAILS` | Adresses qui ont accès à [l'administration](#administrer), séparées par des virgules. Elles sont autorisées d'office. Sans cette variable, la page n'existe pas |
| `TZ` | Fuseau horaire des statistiques, par exemple `Europe/Paris` |
| `OIDC_TRUST_EMAIL` | `true` si le SSO n'envoie pas `email_verified` et que vous faites confiance à ses adresses |
| `LISTEN`, `DATA_DIR` | Déjà réglées dans l'image Docker (`0.0.0.0:8080`, `/data`) |

Sans Docker, lancez le programme `yfokon-server` avec les mêmes variables, `DATA_DIR` compris.

**Dossier du NAS à la place du volume :** le serveur tourne avec l'utilisateur `1000:1000`. Le dossier doit lui appartenir, ou ajoutez `user: "UID:GID"` dans `compose.yml`.

## 3. Régler le proxy

Il doit transmettre les requêtes à `127.0.0.1:8080` et accepter des requêtes de **10 Mo** : le premier envoi contient toutes les tâches.

Caddy :

```
taches.exemple.fr {
    reverse_proxy 127.0.0.1:8080
}
```

nginx :

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    client_max_body_size 10m;
}
```

N'ajoutez pas une page de connexion du proxy devant Yfokon : les applis ne pourraient plus joindre le serveur.

## 4. Relier les appareils

- **Navigateur :** ouvrez l'adresse du serveur.
- **PC et Android :** Réglages, Synchronisation, saisissez l'adresse, puis « Se connecter ». Vérifiez que le navigateur affiche le même code que l'appli.

## Administrer

Ajoutez votre adresse à `ADMIN_EMAILS`, redémarrez, puis ouvrez `https://taches.exemple.fr/admin`. Vous pouvez y :

- autoriser une personne ou retirer son accès, sans redémarrer ;
- voir ses appareils, les déconnecter, ou supprimer son compte ;
- voir la taille de la base, la compacter et télécharger une sauvegarde ;
- consulter des statistiques parfaitement inutiles.

La page ne montre jamais le contenu des tâches, mais la sauvegarde les contient toutes. Les adresses de `ALLOWED_EMAILS` se retirent uniquement dans `compose.yml`.

Avec `OIDC_TRUST_EMAIL=true`, vérifiez que personne ne peut choisir librement son adresse dans le SSO : il suffirait de prendre la vôtre pour devenir administrateur.

## Sauvegarder et restaurer

Ces commandes marchent pendant que le serveur tourne :

```sh
docker compose exec yfokon /yfokon-server backup /data/sauvegarde.db
docker compose cp yfokon:/data/sauvegarde.db .
docker compose exec yfokon /yfokon-server restore /data/sauvegarde.db
```

Ne copiez pas directement `yfokon-server.db` : la copie pourrait être incomplète. Après une restauration, les appareils renvoient ce qu'ils ont. Des éléments supprimés depuis la sauvegarde peuvent réapparaître. La liste des personnes autorisées depuis l'administration reste celle d'avant la restauration, sauf sur un serveur neuf.

## Retirer un accès

- Un appareil : Réglages, Appareils reliés, « Retirer ».
- Une personne : « Retirer l'accès » dans l'administration, ou enlevez son adresse de `ALLOWED_EMAILS` et redémarrez. La désactiver dans le SSO ne coupe pas ses appareils déjà reliés.

## En cas de problème

`docker compose logs yfokon` donne la cause exacte des échecs de connexion.

| Message | Cause probable |
|---|---|
| `discovery: ...` | `OIDC_ISSUER` inexact, ou SSO injoignable depuis le conteneur |
| `The SSO does not send "email_verified"` | Voir `OIDC_TRUST_EMAIL` |
| Erreur de certificat | Le SSO utilise une autorité privée : seules les autorités publiques sont reconnues |

## Développement

```sh
pnpm build:web                        # version web, dans dist-web/
cargo test --manifest-path server/Cargo.toml
pnpm test && pnpm test:e2e            # demandent Node 24
docker build -f server/Dockerfile -t yfokon-server .
```
