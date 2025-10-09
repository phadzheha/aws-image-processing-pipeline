import { APIGatewayProxyEvent, APIGatewayProxyResult } from 'aws-lambda'
import { DynamoDBClient } from '@aws-sdk/client-dynamodb'
import { DynamoDBDocumentClient, GetCommand } from '@aws-sdk/lib-dynamodb'

const dynamoClient = new DynamoDBClient({})
const docClient = DynamoDBDocumentClient.from(dynamoClient)

const PROCESSING_STATUS_TABLE_NAME = process.env.PROCESSING_STATUS_TABLE_NAME!

export const handler = async (event: APIGatewayProxyEvent): Promise<APIGatewayProxyResult> => {
  try {
    console.log('Event:', JSON.stringify(event, null, 2))

    const imageId = event.pathParameters?.imageId

    if (!imageId) {
      return {
        statusCode: 400,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
        body: JSON.stringify({
          error: 'imageId is required in the path'
        })
      }
    }

    console.log(`Checking status for ImageId: ${imageId}`)

    const result = await docClient.send(
      new GetCommand({
        TableName: PROCESSING_STATUS_TABLE_NAME,
        Key: {
          ImageId: imageId
        }
      })
    )

    if (!result.Item) {
      return {
        statusCode: 404,
        headers: {
          'Content-Type': 'application/json',
          'Access-Control-Allow-Origin': '*'
        },
        body: JSON.stringify({
          error: 'Image not found',
          imageId: imageId
        })
      }
    }

    const status = result.Item

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        imageId: imageId,
        processingStatus: status.ProcessingStatus,
        createdAt: status.CreatedAt,
        updatedAt: status.UpdatedAt,
        completedAt: status.CompletedAt || null,
        errorMessage: status.ErrorMessage || null
      })
    }
  } catch (error) {
    console.error('Error:', error)

    return {
      statusCode: 500,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*'
      },
      body: JSON.stringify({
        error: 'Internal server error'
      })
    }
  }
}
