variable "enable_waf" {
  description = "Turn on one separately billable IP rate rule for the public distribution."
  type        = bool
  nullable    = false
}

resource "aws_wafv2_web_acl" "site" {
  provider    = aws.global
  count       = var.enable_waf ? 1 : 0
  name        = local.label
  scope       = "CLOUDFRONT"
  description = "Rate control for the public static archive"
  default_action {
    allow {}
  }
  rule {
    name     = "LimitRequestsPerIP"
    priority = 1
    action {
      block {
        custom_response {
          response_code = 429
          response_header {
            name  = "Retry-After"
            value = "60"
          }
        }
      }
    }
    statement {
      rate_based_statement {
        limit                 = 1500
        aggregate_key_type    = "IP"
        evaluation_window_sec = 300
      }
    }
    visibility_config {
      cloudwatch_metrics_enabled = true
      metric_name                = "ZenbunPublicRateLimit"
      sampled_requests_enabled   = false
    }
  }
  visibility_config {
    cloudwatch_metrics_enabled = true
    metric_name                = "ZenbunPublicACL"
    sampled_requests_enabled   = false
  }
}
