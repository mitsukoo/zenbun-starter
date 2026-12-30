resource "aws_acm_certificate" "site" {
  provider          = aws.global
  domain_name       = local.domain
  validation_method = "DNS"
  lifecycle { create_before_destroy = true }
}

resource "aws_route53_record" "proof" {
  zone_id         = local.zone
  name            = one(aws_acm_certificate.site.domain_validation_options).resource_record_name
  type            = one(aws_acm_certificate.site.domain_validation_options).resource_record_type
  ttl             = 300
  records         = [one(aws_acm_certificate.site.domain_validation_options).resource_record_value]
  allow_overwrite = false
}

resource "aws_acm_certificate_validation" "site" {
  provider                = aws.global
  certificate_arn         = aws_acm_certificate.site.arn
  validation_record_fqdns = [aws_route53_record.proof.fqdn]
}
