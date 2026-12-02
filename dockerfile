FROM caddy:2-alpine

RUN apk add --no-cache curl tar libc6-compat && \
    curl -L "https://github.com/SagerNet/sing-box/releases/download/v1.10.7/sing-box-1.10.7-linux-amd64.tar.gz" -o sb.tar.gz && \
    tar -xzf sb.tar.gz && \
    mv sing-box-*/sing-box /usr/local/bin/ && \
    rm -rf sb.tar.gz sing-box-*

COPY config_nube.json /etc/sing-box/config.json
COPY Caddyfile /etc/caddy/Caddyfile

EXPOSE 7860

CMD ["sh", "-c", "sing-box run -c /etc/sing-box/config.json & exec caddy run --config /etc/caddy/Caddyfile --adapter caddyfile"]