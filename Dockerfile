FROM nginx:alpine

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY index.html admin.html style.css shared.js app.js admin.js /usr/share/nginx/html/

EXPOSE 80
