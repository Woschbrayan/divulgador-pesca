# Página inicial pública. O certbot acrescenta o HTTPS. O painel não é exposto aqui.
server {
    listen 80;
    listen [::]:80;
    server_name afiliado.woschsoftware.com;
    root /var/www/afiliado.woschsoftware.com;
    index index.html;
    add_header X-Content-Type-Options nosniff always;
    add_header X-Frame-Options DENY always;
    location / { try_files $uri $uri/ =404; }
}
