// Public server only: writes the configuration of the gateway (Caddy), the single door to Floci
// from the internet. Floci itself is never exposed, because it has a well-known administrator.
// Only three things pass: the API, the banner images and the website.
const fs = require('fs');
const path = require('path');
const { NAMES, PUBLIC_URL } = require('./config');

const FLOCI = 'floci:4566';

// Floci picks the service by the host name. X-Forwarded-Host would override it, so it is removed.
const proxy = (indent, host) =>
  [
    `reverse_proxy ${FLOCI} {`,
    ...(host ? [`\theader_up Host ${host}`] : []),
    '\theader_up -X-Forwarded-Host',
    '}',
  ].join(`\n${indent}`);

function writeGatewayConfig(apiId) {
  // Caddy gets the HTTPS certificate for this name by itself.
  // "route" keeps the rules in the order they are written.
  const text = `${new URL(PUBLIC_URL).host} {
	encode gzip

	route {
		# Requests that try to talk to AWS directly are refused.
		request_header -X-Amz-*
		@aws header Authorization AWS*
		respond @aws 403

		handle /api/* {
			rewrite * /${NAMES.stage}{uri}
			${proxy('\t\t\t', `${apiId}.execute-api.localhost.floci.io:4566`)}
		}

		# Banner images: read only.
		handle /${NAMES.bannersBucket}/banners/* {
			route {
				@write not method GET HEAD
				respond @write 405
				request_header -Authorization
				rewrite * {path}?
				${proxy('\t\t\t\t')}
			}
		}

		# Everything else is the website. Page addresses such as /events get index.html.
		handle {
			route {
				@write not method GET HEAD
				respond @write 405
				request_header -Authorization
				@file path /assets/* /robots.txt
				handle @file {
					rewrite * {path}?
					${proxy('\t\t\t\t\t', `${NAMES.webBucket}.s3-website.localhost.floci.io:4566`)}
				}
				handle {
					rewrite * /index.html?
					${proxy('\t\t\t\t\t', `${NAMES.webBucket}.s3-website.localhost.floci.io:4566`)}
				}
			}
		}
	}
}
`;
  fs.writeFileSync(path.join(__dirname, 'Caddyfile'), text);
}

module.exports = { writeGatewayConfig };
