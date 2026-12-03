import json
import os
import socket
import subprocess


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


_JWT_TOOL_GO = r'''package main

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"math/big"
	"os"
	"time"
)

func b64url(b []byte) string {
	return base64.RawURLEncoding.EncodeToString(b)
}

func signES256(priv *ecdsa.PrivateKey, kid, sub, aud string, exp time.Time) (string, error) {
	hdr, _ := json.Marshal(map[string]string{
		"alg": "ES256",
		"typ": "JWT",
		"kid": kid,
	})
	claims, _ := json.Marshal(map[string]interface{}{
		"sub": sub,
		"aud": []string{aud},
		"exp": exp.Unix(),
		"iat": time.Now().Unix(),
	})
	signingInput := b64url(hdr) + "." + b64url(claims)
	sum := sha256.Sum256([]byte(signingInput))
	r, s, err := ecdsa.Sign(rand.Reader, priv, sum[:])
	if err != nil {
		return "", err
	}
	sig := make([]byte, 64)
	r.FillBytes(sig[:32])
	s.FillBytes(sig[32:])
	return signingInput + "." + b64url(sig), nil
}

func main() {
	aud := os.Args[1]
	botID := os.Args[2]
	priv, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		panic(err)
	}
	xb := make([]byte, 32)
	yb := make([]byte, 32)
	priv.PublicKey.X.FillBytes(xb)
	priv.PublicKey.Y.FillBytes(yb)
	jwks := map[string]interface{}{
		"keys": []map[string]interface{}{
			{
				"kty": "EC",
				"kid": "e2e-key-1",
				"use": "sig",
				"alg": "ES256",
				"crv": "P-256",
				"x":   b64url(xb),
				"y":   b64url(yb),
			},
		},
	}
	exp := time.Now().Add(10 * time.Minute)
	botJWT1, err := signES256(priv, "e2e-key-1", botID, aud, exp)
	if err != nil {
		panic(err)
	}
	botJWT2, err := signES256(priv, "e2e-key-1", botID, aud, exp.Add(time.Minute))
	if err != nil {
		panic(err)
	}
	atelierJWT, err := signES256(priv, "e2e-key-1", "spiffe://nuage/host/atelier/bot", aud, exp)
	if err != nil {
		panic(err)
	}
	_ = big.NewInt(0)
	out, _ := json.Marshal(map[string]interface{}{
		"jwks":        jwks,
		"bot_jwt_1":  botJWT1,
		"bot_jwt_2":  botJWT2,
		"atelier_jwt": atelierJWT,
	})
	fmt.Println(string(out))
}
'''


_DB_TOOL_GO = r'''package main

import (
	"crypto/rand"
	"database/sql"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/url"
	"os"

	_ "github.com/jackc/pgx/v5/stdlib"
)

func main() {
	action := os.Args[1]
	baseDSN := os.Args[2]
	u, err := url.Parse(baseDSN)
	if err != nil {
		panic(err)
	}
	conn, err := sql.Open("pgx", baseDSN)
	if err != nil {
		panic(err)
	}
	defer conn.Close()

	switch action {
	case "create":
		buf := make([]byte, 8)
		if _, err := rand.Read(buf); err != nil {
			panic(err)
		}
		dbName := "e2e_" + hex.EncodeToString(buf)
		if _, err := conn.Exec(fmt.Sprintf(`CREATE DATABASE %s`, dbName)); err != nil {
			panic(err)
		}
		testURL := *u
		testURL.Path = "/" + dbName
		out, _ := json.Marshal(map[string]string{
			"db_name": dbName,
			"dsn":     testURL.String(),
		})
		fmt.Println(string(out))
	case "drop":
		dbName := os.Args[3]
		if _, err := conn.Exec(fmt.Sprintf(`DROP DATABASE IF EXISTS %s WITH (FORCE)`, dbName)); err != nil {
			panic(err)
		}
	default:
		panic("unknown action: " + action)
	}
}
'''


def create_e2e_postgres_db(tmpdir: str, backend_dir: str, base_dsn: str) -> tuple[str, str, str]:
    src_path = os.path.join(tmpdir, "dbtool.go")
    with open(src_path, "w", encoding="utf-8") as f:
        f.write(_DB_TOOL_GO)
    res = subprocess.run(
        ["go", "run", src_path, "create", base_dsn],
        cwd=backend_dir,
        check=True,
        capture_output=True,
        text=True,
    )
    data = json.loads(res.stdout)
    return src_path, data["db_name"], data["dsn"]


def generate_test_spiffe_material(tmpdir: str, audience: str, bot_id: str) -> dict:
    src_path = os.path.join(tmpdir, "jwttool.go")
    with open(src_path, "w", encoding="utf-8") as f:
        f.write(_JWT_TOOL_GO)
    res = subprocess.run(
        ["go", "run", src_path, audience, bot_id],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(res.stdout)


PASSPHRASE = "nuage-preview"
USERS_JSON = json.dumps(
    [
        {
            "id": "U01PREVIEW",
            "name": "preview",
            "display_name": "Preview User",
            "passphrase_hash": "$2a$10$RepBxy1AUCcxSMy1ji9PxueGMS.2UR5E8L.HtDpEzL9EvVGFl8Omu",
        }
    ]
)


def start_backend(tmpdir, backend_dir, port, e2e_postgres_dsn, jwks_url, audience, slack_apps_file):
    server_bin = os.path.join(tmpdir, "server")
    subprocess.run(
        ["go", "build", "-o", server_bin, "./cmd/server"],
        cwd=backend_dir,
        check=True,
    )

    env = os.environ.copy()
    env.update(
        {
            "PORT": str(port),
            "POSTGRES_DSN": e2e_postgres_dsn,
            "VAPID_PUBLIC_KEY": "test-vapid-public-key",
            "VAPID_PRIVATE_KEY": "test-vapid-private-key",
            "VAPID_SUBJECT": "mailto:test@example.com",
            "COOKIE_SIGNING_KEY": "e2e-test-cookie-signing-key-32bytes!",
            "USERS_JSON": USERS_JSON,
            "SPIFFE_JWKS_URL": jwks_url,
            "SPIFFE_JWT_AUDIENCE": audience,
            "SLACK_APPS_CONFIG_PATH": slack_apps_file,
        }
    )

    subprocess.run(
        [server_bin, "migrate", "up"],
        env={"POSTGRES_DSN": env["POSTGRES_DSN"], "PATH": env.get("PATH", "")},
        check=True,
    )

    return subprocess.Popen(
        [server_bin], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
