variable "publish_dns" {
  description = "Create records only after verifying the deployment and all uploaded objects."
  type        = bool
  nullable    = false
}
resource "aws_route53_record" "web" {
  for_each        = var.publish_dns ? toset(["A", "AAAA"]) : toset([])
  zone_id         = local.zone
  name            = local.domain
  type            = each.key
  allow_overwrite = false
  alias {
    name                   = aws_cloudfront_distribution.site.domain_name
    zone_id                = aws_cloudfront_distribution.site.hosted_zone_id
    evaluate_target_health = false
  }
}
