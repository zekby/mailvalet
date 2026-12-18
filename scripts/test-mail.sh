#!/usr/bin/env bash
set -euo pipefail

readonly image=greenmail/standalone:2.1.18@sha256:11ba29c211422f2fcceeec22b963fa7cec888a6737a754bfefaf45ea5098a73a
directory=$(mktemp -d)
container=
clean_mail_fixture() {
	if [[ -n "$container" ]]; then
		docker container rm --force "$container" >/dev/null || true
	fi
	rm -rf -- "$directory"
}
trap clean_mail_fixture EXIT

# Only this run's GreenMail instance gets a server key. The test process receives the public CA.
export MAIL_STORE_PASS
MAIL_STORE_PASS=$(openssl rand -hex 24)
openssl req -x509 -newkey rsa:2048 -days 1 -subj '/CN=Mailvalet test CA' \
	-addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign,cRLSign' \
	-keyout "$directory/ca.key" -out "$directory/ca.pem" -passout env:MAIL_STORE_PASS
openssl req -new -newkey rsa:2048 -subj '/CN=localhost' \
	-keyout "$directory/server.key" -out "$directory/server.csr" -passout env:MAIL_STORE_PASS
openssl x509 -req -in "$directory/server.csr" -days 1 -set_serial 2 \
	-CA "$directory/ca.pem" -CAkey "$directory/ca.key" -passin env:MAIL_STORE_PASS \
	-extfile <(printf '%s\n' 'subjectAltName=DNS:localhost,IP:127.0.0.1' 'extendedKeyUsage=serverAuth' 'basicConstraints=CA:FALSE') \
	-out "$directory/server.pem"
openssl pkcs12 -export -name greenmail -inkey "$directory/server.key" -in "$directory/server.pem" \
	-certfile "$directory/ca.pem" -passin env:MAIL_STORE_PASS -passout env:MAIL_STORE_PASS -out "$directory/mail.p12"
# The container runs under a separate uid. The mount contains the encrypted keystore only.
chmod 644 "$directory/mail.p12"
GREENMAIL_OPTS="-Dgreenmail.setup.test.all -Dgreenmail.hostname=0.0.0.0"
GREENMAIL_OPTS+=" -Dgreenmail.users=me:app-password@example.com,friend:app-password@example.com -Dgreenmail.users.login=email"
GREENMAIL_OPTS+=" -Dgreenmail.tls.keystore.file=/tmp/mail.p12 -Dgreenmail.tls.keystore.password=$MAIL_STORE_PASS -Dgreenmail.tls.key.password=$MAIL_STORE_PASS"
export GREENMAIL_OPTS
container=$(docker run -d -p 127.0.0.1:3465:3465 -p 127.0.0.1:3993:3993 \
	--mount "type=bind,source=$directory/mail.p12,target=/tmp/mail.p12,readonly" -e GREENMAIL_OPTS "$image")
unset GREENMAIL_OPTS MAIL_STORE_PASS

MAIL_TEST_HOST=127.0.0.1 MAIL_TEST_CA="$directory/ca.pem" bun run test
