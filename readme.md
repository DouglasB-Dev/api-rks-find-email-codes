# find-email-codes

API en Express que consulta un buzón IMAP y devuelve el código más reciente de Stellar MLS.

## Requisitos

- Node.js 18 o superior
- Acceso IMAP válido para la cuenta configurada

## Variables de entorno

Crea un archivo `.env` con estas variables:

```env
IMAP_USER="correo@dominio.com"
IMAP_PASS="app-password-o-password"
IMAP_HOST="imap.gmail.com"
IMAP_PORT=993
IMAP_TLS=true
IMAP_FAMILY=4
PORT=3004
```

## Instalación

```bash
npm install
```

## Ejecución local

```bash
npm start
```

Servidor por defecto:

```text
GET http://localhost:3004/find-email-codes
```

## Respuesta exitosa

```json
{
	"code": "123456"
}
```

## Posibles errores

- `404` cuando no existe un correo con el asunto esperado o no se encuentra el código.
- `410` cuando el correo más reciente supera los 15 minutos de antigüedad.
- `500` cuando falla la conexión IMAP, faltan variables de entorno o la fecha del correo es inválida.

## Regla de búsqueda

La API busca en `INBOX` el correo más reciente cuyo asunto sea exactamente:

```text
Stellar MLS - New Authentication Request
```

Después extrae un código de 6 dígitos ubicado después de la frase:

```text
Your Stellar MLS One-Time Passcode is:
```

## Nota de conectividad

En este entorno se detectó que Gmail IMAP responde correctamente al forzar IPv4. Por eso el servicio usa `IMAP_FAMILY=4` por defecto. Si tu red soporta IPv6 sin problemas, puedes cambiar ese valor.

## PM2

Ejecuta el servicio con PM2:

```bash
pm2 start pm2/ecosystem.config.cjs
```
