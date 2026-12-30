locals {
  archive = jsondecode(file("${path.module}/release.json"))
}
resource "aws_cloudfront_function" "gate" {
  name    = "${local.label}-paths"
  runtime = "cloudfront-js-2.0"
  comment = "Restrict host and path to the published Zenbun library"
  publish = true
  # The publisher owns gate code after bootstrap, including rollback.
  lifecycle {
    ignore_changes = [code]
    precondition {
      condition     = local.archive.version != "p2-0000000000000000"
      error_message = "Copy aws/release.json from admin:export before deployment."
    }
  }
  code = templatefile("${path.module}/gate.js.tftpl", {
    domain  = local.domain
    js      = local.archive.js
    css     = local.archive.css
    version = local.archive.version
    total   = local.archive.articles
  })
}
resource "aws_cloudfront_origin_access_control" "site" {
  name                              = local.label
  description                       = "Read only from the Zenbun production S3 bucket"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}
resource "aws_cloudfront_response_headers_policy" "site" {
  name = local.label
  security_headers_config {
    content_security_policy {
      content_security_policy = "default-src 'none'; script-src 'self'; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; object-src 'none'"
      override                = true
    }
    content_type_options {
      override = true
    }
    frame_options {
      frame_option = "DENY"
      override     = true
    }
    referrer_policy {
      referrer_policy = "no-referrer"
      override        = true
    }
    strict_transport_security {
      access_control_max_age_sec = 31536000
      include_subdomains         = false
      preload                    = false
      override                   = true
    }
  }
  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "geolocation=(), microphone=(), camera=()"
      override = true
    }
  }
}
resource "aws_cloudfront_distribution" "site" {
  comment             = local.label
  aliases             = [local.domain]
  web_acl_id          = var.enable_waf ? aws_wafv2_web_acl.site[0].arn : null
  enabled             = true
  is_ipv6_enabled     = true
  http_version        = "http2and3"
  price_class         = "PriceClass_200"
  default_root_object = "index.html"
  wait_for_deployment = false
  origin {
    origin_id                = "private-s3"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.site.id
  }
  default_cache_behavior {
    target_origin_id       = "private-s3"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true
    # Managed CachingOptimized. Ignore URL parameters, cookies and search text.
    cache_policy_id            = "658327ea-f89d-4fab-a63d-7e88639e58f6"
    response_headers_policy_id = aws_cloudfront_response_headers_policy.site.id
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.gate.arn
    }
  }
  restrictions {
    geo_restriction { restriction_type = "none" }
  }
  viewer_certificate {
    acm_certificate_arn      = aws_acm_certificate_validation.site.certificate_arn
    ssl_support_method       = "sni-only"
    minimum_protocol_version = "TLSv1.2_2021"
  }
  lifecycle { prevent_destroy = true }
}
output "url" {
  value = "https://${local.domain}/"
}
output "bucket" {
  value = aws_s3_bucket.site.id
}
output "distribution_id" {
  value = aws_cloudfront_distribution.site.id
}
output "edge_domain" {
  value = aws_cloudfront_distribution.site.domain_name
}
