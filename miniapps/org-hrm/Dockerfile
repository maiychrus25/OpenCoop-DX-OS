# SPDX-License-Identifier: MIT
# SPDX-FileCopyrightText: 2026 OpenTea Developers
FROM golang:1.27-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY *.go ./
COPY templates/ templates/
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /org-hrm .

FROM scratch
COPY --from=build /org-hrm /org-hrm
USER 10001:10001
EXPOSE 8080
ENTRYPOINT ["/org-hrm"]
